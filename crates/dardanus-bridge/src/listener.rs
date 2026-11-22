//! The accept loop and the per-connection HTTP/1.1 driver.
//!
//! `axum::serve` (used before) sets no hyper timer, so request heads had no read timeout,
//! idle keep-alive connections lived forever and nothing capped the number of
//! connections; its connection tasks also outlived the server. Here:
//!
//! - a connection slot (`max_connections`) is taken before each accept, so connection
//!   N+1 waits in the OS backlog and earlier ones keep being served;
//! - hyper gets a timer and `header_read_timeout`, which in hyper 1.x also starts again
//!   when a keep-alive connection goes idle, so slow heads and idle connections close
//!   (without a response); heads are limited by `MAX_BUF` and `MAX_HEADERS`;
//! - every connection task lives in a `JoinSet` owned by the server task: on `shutdown`
//!   idle connections are closed at once, the others after their current response, and
//!   whatever is left after `shutdown_grace` is aborted; when the server task is aborted
//!   (dropping the `Bridge`), the `JoinSet` aborts every connection with it;
//! - accept errors never stop the loop: connection-level errors are retried at once,
//!   others (out of handles, for one) after a short backoff that doubles up to
//!   `ACCEPT_BACKOFF_MAX`; each is logged at debug with a running count.

use std::convert::Infallible;
use std::io;
use std::sync::Arc;
use std::time::Duration;

use hyper::body::Incoming;
use hyper::server::conn::http1;
use hyper::service::service_fn;
use hyper_util::rt::{TokioIo, TokioTimer};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{OwnedSemaphorePermit, Semaphore, oneshot, watch};
use tokio::task::JoinSet;

use crate::server::{self, Shared};

/// hyper's read buffer, which bounds a request head (431 beyond it).
const MAX_BUF: usize = 16 << 10;
/// Header fields per request head (431 beyond it).
const MAX_HEADERS: usize = 32;
const ACCEPT_BACKOFF_MIN: Duration = Duration::from_millis(1);
const ACCEPT_BACKOFF_MAX: Duration = Duration::from_millis(100);

fn is_connection_error(e: &io::Error) -> bool {
    matches!(
        e.kind(),
        io::ErrorKind::ConnectionRefused
            | io::ErrorKind::ConnectionAborted
            | io::ErrorKind::ConnectionReset
            | io::ErrorKind::Interrupted
            | io::ErrorKind::WouldBlock
    )
}

/// Serves `listener` until `stop` fires (or its sender is dropped), then shuts the
/// connections down (see the module notes).
pub(crate) async fn serve(listener: TcpListener, shared: Arc<Shared>, mut stop: oneshot::Receiver<()>) {
    let config = shared.config().clone();
    let slots = Arc::new(Semaphore::new(config.max_connections.max(1)));
    let (closing, closing_rx) = watch::channel(false);
    let mut builder = http1::Builder::new();
    builder
        .timer(TokioTimer::new())
        .header_read_timeout(config.header_read_timeout)
        .max_buf_size(MAX_BUF)
        .max_headers(MAX_HEADERS)
        .keep_alive(true);
    let mut connections = JoinSet::new();
    let mut accept_errors: u64 = 0;
    let mut backoff = ACCEPT_BACKOFF_MIN;

    'serve: loop {
        let slot = tokio::select! {
            biased;
            _ = &mut stop => break 'serve,
            Some(_) = connections.join_next() => continue 'serve,
            slot = slots.clone().acquire_owned() => match slot {
                Ok(slot) => slot,
                Err(_) => break 'serve,
            },
        };
        let stream = loop {
            tokio::select! {
                biased;
                _ = &mut stop => break 'serve,
                Some(_) = connections.join_next() => {}
                accepted = listener.accept() => match accepted {
                    Ok((stream, _)) => {
                        backoff = ACCEPT_BACKOFF_MIN;
                        break stream;
                    }
                    Err(e) => {
                        accept_errors = accept_errors.saturating_add(1);
                        tracing::debug!(errors = accept_errors, kind = ?e.kind(), "bridge accept failed");
                        if !is_connection_error(&e) {
                            tokio::select! {
                                biased;
                                _ = &mut stop => break 'serve,
                                () = tokio::time::sleep(backoff) => {}
                            }
                            backoff = (backoff * 2).min(ACCEPT_BACKOFF_MAX);
                        }
                    }
                },
            }
        };
        connections.spawn(connection(stream, shared.clone(), builder.clone(), closing_rx.clone(), slot));
    }

    drop(listener);
    let _ = closing.send(true);
    let drained =
        tokio::time::timeout(config.shutdown_grace, async { while connections.join_next().await.is_some() {} }).await;
    if drained.is_err() {
        tracing::debug!(open = connections.len(), "bridge connections aborted after the shutdown grace");
        connections.shutdown().await;
    }
}

async fn closed(closing: &mut watch::Receiver<bool>) {
    // An error means the server task is gone, which is a shutdown too.
    let _ = closing.wait_for(|c| *c).await;
}

async fn connection(
    stream: TcpStream,
    shared: Arc<Shared>,
    builder: http1::Builder,
    mut closing: watch::Receiver<bool>,
    _slot: OwnedSemaphorePermit,
) {
    let _ = stream.set_nodelay(true);
    let service = service_fn(move |req: hyper::Request<Incoming>| {
        let shared = shared.clone();
        async move { Ok::<_, Infallible>(server::dispatch(&shared, req).await) }
    });
    let mut conn = std::pin::pin!(builder.serve_connection(TokioIo::new(stream), service));
    let served = tokio::select! {
        served = conn.as_mut() => served,
        () = closed(&mut closing) => {
            // Idle connections close at once; a request in progress gets its response.
            conn.as_mut().graceful_shutdown();
            conn.as_mut().await
        }
    };
    if let Err(e) = served {
        tracing::debug!(timeout = e.is_timeout(), parse = e.is_parse(), "bridge connection closed with an error");
    }
}

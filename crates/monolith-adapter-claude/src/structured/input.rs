//! A process's stdin: one writer thread per process takes the lines from a channel and
//! writes them in order, so nothing on the async side ever waits on a pipe write.
//!
//! A Windows anonymous pipe buffers about 4 KiB. A long message (an image is one line of up
//! to about 40 MB of base64) blocks its write for as long as the CLI does not read, and a CLI
//! whose event loop hangs reads nothing. Stop, app exit and every other caller must still
//! end: [`Input::close`] drops the channel at once, the writer drops the pipe after the
//! lines queued before it (the CLI sees the end of its input), and when the process ends
//! meanwhile (the job, after the grace), the blocked write fails and so does every line
//! behind it. A caller waits for its line at most a bound of its own; a line whose caller
//! stopped waiting before its write began is never written.

use std::io::{ErrorKind, Write};
use std::sync::Mutex;
use std::sync::mpsc;

use tokio::sync::oneshot;

use super::lock;

/// What became of one line: written in full, or why not.
pub(super) type Written = oneshot::Receiver<std::io::Result<()>>;

struct Line {
    bytes: Vec<u8>,
    done: oneshot::Sender<std::io::Result<()>>,
}

/// The input end of one process.
pub(super) struct Input {
    lines: Mutex<Option<mpsc::Sender<Line>>>,
}

impl Input {
    /// Starts the writer thread of `pipe`; without a pipe the input counts as closed.
    pub(super) fn start<W: Write + Send + 'static>(pipe: Option<W>, pid: u32) -> std::io::Result<Input> {
        let Some(pipe) = pipe else { return Ok(Input { lines: Mutex::new(None) }) };
        let (tx, rx) = mpsc::channel();
        std::thread::Builder::new().name(format!("chat-stdin-{pid}")).spawn(move || write_lines(pipe, &rx))?;
        Ok(Input { lines: Mutex::new(Some(tx)) })
    }

    /// The input takes lines (it was not closed).
    pub(super) fn is_open(&self) -> bool {
        lock(&self.lines).is_some()
    }

    /// Ends the input without waiting: no line is taken from now on, and the pipe closes
    /// once the lines queued before are written (or fail). Returns whether it was open.
    pub(super) fn close(&self) -> bool {
        lock(&self.lines).take().is_some()
    }

    /// Queues one line. Fails at once (`BrokenPipe`) when the input is closed or the writer
    /// has ended.
    pub(super) fn send(&self, bytes: Vec<u8>) -> std::io::Result<Written> {
        let (done, written) = oneshot::channel();
        let lines = lock(&self.lines);
        let tx = lines.as_ref().ok_or_else(|| std::io::Error::from(ErrorKind::BrokenPipe))?;
        tx.send(Line { bytes, done }).map_err(|_| std::io::Error::from(ErrorKind::BrokenPipe))?;
        Ok(written)
    }
}

/// The writer thread: every line in order, until the channel closes (then the pipe drops).
/// After a failed write the stream is cut in the middle of a line, so every later line fails
/// with the same error.
fn write_lines<W: Write>(mut pipe: W, lines: &mpsc::Receiver<Line>) {
    let mut failed: Option<ErrorKind> = None;
    for line in lines {
        if line.done.is_closed() {
            // Its caller stopped waiting before the write began.
            continue;
        }
        let written = match failed {
            Some(kind) => Err(kind.into()),
            None => pipe.write_all(&line.bytes).and_then(|()| pipe.flush()),
        };
        if let Err(e) = &written {
            failed.get_or_insert(e.kind());
        }
        let _ = line.done.send(written);
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use std::sync::Arc;
    use std::time::Duration;

    use super::*;

    /// A pipe end that keeps what was written and says when it was dropped.
    #[derive(Clone, Default)]
    struct Kept {
        bytes: Arc<Mutex<Vec<u8>>>,
        dropped: Arc<std::sync::atomic::AtomicBool>,
    }

    struct KeptEnd(Kept);

    impl Write for KeptEnd {
        fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
            lock(&self.0.bytes).extend_from_slice(buf);
            Ok(buf.len())
        }
        fn flush(&mut self) -> std::io::Result<()> {
            Ok(())
        }
    }

    impl Drop for KeptEnd {
        fn drop(&mut self) {
            self.0.dropped.store(true, std::sync::atomic::Ordering::SeqCst);
        }
    }

    /// A pipe whose reader never reads: every write blocks until the process ends, then
    /// fails as a broken pipe does.
    struct Deaf(mpsc::Receiver<()>);

    impl Write for Deaf {
        fn write(&mut self, _: &[u8]) -> std::io::Result<usize> {
            let _ = self.0.recv();
            Err(ErrorKind::BrokenPipe.into())
        }
        fn flush(&mut self) -> std::io::Result<()> {
            Ok(())
        }
    }

    #[tokio::test]
    async fn lines_go_out_in_order_and_the_pipe_closes_after_them() {
        let kept = Kept::default();
        let input = Input::start(Some(KeptEnd(kept.clone())), 1).unwrap();
        let a = input.send(b"one\n".to_vec()).unwrap();
        let b = input.send(b"two\n".to_vec()).unwrap();
        assert!(input.close() && !input.is_open() && !input.close());
        assert_eq!(input.send(b"three\n".to_vec()).unwrap_err().kind(), ErrorKind::BrokenPipe);
        a.await.unwrap().unwrap();
        b.await.unwrap().unwrap();
        let deadline = std::time::Instant::now() + Duration::from_secs(10);
        while !kept.dropped.load(std::sync::atomic::Ordering::SeqCst) && std::time::Instant::now() < deadline {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        assert!(kept.dropped.load(std::sync::atomic::Ordering::SeqCst), "the end of input follows the queued lines");
        assert_eq!(*lock(&kept.bytes), b"one\ntwo\n");
        assert!(!Input::start(None::<KeptEnd>, 2).unwrap().is_open(), "no pipe: closed");
    }

    /// A pipe whose reader starts reading late: the first write waits for `go`.
    struct Late(mpsc::Receiver<()>, KeptEnd);

    impl Write for Late {
        fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
            let _ = self.0.recv();
            self.1.write(buf)
        }
        fn flush(&mut self) -> std::io::Result<()> {
            Ok(())
        }
    }

    #[tokio::test]
    async fn a_line_whose_caller_gave_up_before_its_write_is_never_written() {
        let kept = Kept::default();
        let (go, wait) = mpsc::channel();
        let input = Input::start(Some(Late(wait, KeptEnd(kept.clone()))), 1).unwrap();
        let first = input.send(b"message\n".to_vec()).unwrap();
        drop(input.send(b"interrupt\n".to_vec()).unwrap());
        let last = input.send(b"answer\n".to_vec()).unwrap();
        drop(go);
        first.await.unwrap().unwrap();
        last.await.unwrap().unwrap();
        assert_eq!(*lock(&kept.bytes), b"message\nanswer\n");
    }

    #[tokio::test]
    async fn a_reader_that_never_reads_blocks_no_caller_and_close_returns_at_once() {
        let (end, ended) = mpsc::channel();
        let input = Input::start(Some(Deaf(ended)), 1).unwrap();
        // The write blocks inside the writer thread.
        let mut big = std::pin::pin!(input.send(vec![b'x'; 1 << 20]).unwrap());
        assert!(tokio::time::timeout(Duration::from_millis(300), &mut big).await.is_err(), "still blocked");
        let after = input.send(b"later\n".to_vec()).unwrap();
        let started = std::time::Instant::now();
        assert!(input.close());
        assert!(started.elapsed() < Duration::from_millis(100), "close never waits for a write");
        // The process ends (the job, after the grace): the blocked write fails, and so does
        // every line behind it.
        drop(end);
        let failed = tokio::time::timeout(Duration::from_secs(10), big).await.unwrap().unwrap();
        assert_eq!(failed.unwrap_err().kind(), ErrorKind::BrokenPipe);
        let after = tokio::time::timeout(Duration::from_secs(10), after).await.unwrap().unwrap();
        assert_eq!(after.unwrap_err().kind(), ErrorKind::BrokenPipe);
    }
}

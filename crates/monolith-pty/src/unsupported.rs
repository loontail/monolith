//! Placeholder host for platforms without a PTY implementation yet (macOS/Linux arrive
//! later, ADR 0002 "More Information"). It keeps the crate compiling; spawning fails.

#![allow(dead_code)]

use std::fs::File;
use std::time::Duration;

use crate::{PtyConfig, PtyError, Result};

pub(crate) struct Spawned {
    pub console: Console,
    pub input: File,
    pub output: File,
    pub process: Process,
    pub pid: u32,
    pub job: Option<Job>,
    pub host: String,
}

pub(crate) struct Console;

impl Console {
    pub(crate) fn resize(&self, _cols: u16, _rows: u16) -> Result<()> {
        Err(PtyError::Closed)
    }
}

pub(crate) struct Process;

impl Process {
    pub(crate) fn wait(&self, _timeout: Option<Duration>) -> Option<u32> {
        None
    }
}

pub(crate) struct Job;

impl Job {
    pub(crate) fn pids(&self) -> Result<Vec<u32>> {
        Err(PtyError::Spawn("monolith-pty has no PTY host for this platform yet".into()))
    }
}

pub(crate) fn spawn(_config: &PtyConfig) -> Result<Spawned> {
    Err(PtyError::Spawn("monolith-pty has no PTY host for this platform yet".into()))
}

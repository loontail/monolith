//! Core error type.

#[derive(Debug, thiserror::Error)]
pub enum CoreError {
    #[error("invalid input: {0}")]
    Invalid(String),
    #[error("not found: {0}")]
    NotFound(String),
    #[error("refused by policy: {0}")]
    Policy(String),
    #[error("not supported by this provider: {0}")]
    Unsupported(String),
    #[error("vendor CLI error: {0}")]
    Vendor(String),
    #[error("io: {0}")]
    Io(String),
}

pub type Result<T> = std::result::Result<T, CoreError>;

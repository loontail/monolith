//! A stand-in for the GitHub command line (README.md).

fn main() -> std::process::ExitCode {
    fake_git_tools::cli::main(fake_git_tools::cli::Cli::Gh)
}

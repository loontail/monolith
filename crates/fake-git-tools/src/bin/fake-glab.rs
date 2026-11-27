//! A stand-in for the GitLab command line (README.md).

fn main() -> std::process::ExitCode {
    fake_git_tools::cli::main(fake_git_tools::cli::Cli::Glab)
}

// The frame is cross-site (localhost against 127.0.0.1), so site isolation puts it in its
// own renderer: the runner reaches it only through a flattened CDP session.
document.getElementById('f').src = `http://localhost:${location.port}/inner.html`;

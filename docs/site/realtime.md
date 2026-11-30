# Realtime updates

> Publishes reach running apps in seconds.

When realtime is on (SDK settings), the SDK keeps a socket to your product's channel. A publish broadcasts the
version and changed keys — never values — and the SDK refetches and calls your update listener. As with Firebase,
**activate inside the listener** when it is safe for the screen to change.

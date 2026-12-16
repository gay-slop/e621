# e621 mobile

A web app for browsing [e621](https://e621.net), fine-tuned for the iPhone and built on e621's v2 API.

It is meant to be added to the Home Screen, where it runs full screen like a native app. It was made for the iPhone 15 and tested at its size, but it works on any modern phone browser.

**Open it:** https://gay-slop.github.io/e621/

<p>
  <img src="screenshots/1-posts.jpg" width="200" alt="Search results grid">
  <img src="screenshots/2-post.jpg" width="200" alt="Post view">
  <img src="screenshots/3-search.jpg" width="200" alt="Saved and recent searches">
  <img src="screenshots/4-autocomplete.jpg" width="200" alt="Tag autocomplete">
</p>

## Features

- **Posts** ordered by Hot by default, optionally split by day, week or month, in a two-column grid. Pull down to refresh.
- **Search** with autocomplete for tags and meta tags (`rating:`, `type:`, `score:`…), an order dropdown, and saved and recent searches.
- **Post view** with the media in a fixed square, then title, artist, score, description, pools, tags and comments. Swipe sideways for the next or previous post; tap a tag to search for it.
- **Full screen** by tapping the media or pulling down on the post: pinch to zoom, double tap for 2×, keep zooming across posts, pinch out or swipe to leave. Landscape shows the media full screen.
- **Videos** play inline with sound, start preloading before you reach them, and have their own controls.
- **Navigation** with a left-edge swipe back, and a separate history for each tab.
- **Account:** log in with your e621 username and API key to favorite and vote, see your favorites, and use your account's blacklist.
- Ratings filter, blacklist, image and video quality settings, and a backup of your settings and searches.

## Install on iPhone

1. Open https://gay-slop.github.io/e621/ in Safari.
2. Tap Share → **Add to Home Screen**.
3. Optionally, log in under Settings → Account. The API key is on your e621 account page, under *Manage API Access*.

## How it works

- No server and no build step: the app is static HTML, CSS and JavaScript modules, served as-is by GitHub Pages.
- The browser talks to e621 directly (`js/e621.js`). Requests are spaced at least 500 ms apart, within e621's rate limit. Media loads straight from e621's file server.
- Your API key, settings and searches are stored only in your browser (`localStorage`). Nothing is sent anywhere except to e621.

```
index.html            entry point
manifest.webmanifest  Home Screen app manifest
assets/               stylesheet and icons
js/                   app modules (app.js is the entry, e621.js the API client)
screenshots/          images for this README
```

To run it locally, serve the folder with any static file server, e.g. `python3 -m http.server`, and open it in a browser.

This is an unofficial client; it is not affiliated with e621.

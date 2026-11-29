# The link preview picture

What people see when a sollos3.com link is shared in a message or on social
media: `src/app/opengraph-image.png` (1200 x 630).

It copies the homepage hero: logo, headline, Inter, indigo glow and product
screens. It is a picture, so it does NOT follow the site by itself. When the
homepage headline, logo or `src/assets/landing` screens change, edit
`source.html` to match and redraw it:

    node docs/link-preview/render.mjs

The script refuses to save if Inter or a screen failed to load. (The old
code-drawn version asked for Inter without loading it, and shipped in thin
Geist for seven months.) Look at the picture small, about 300 px wide, before
committing: that is how it is seen.

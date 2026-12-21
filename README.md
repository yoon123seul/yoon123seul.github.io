# Mintaek Lim — Personal Website

Static academic homepage (plain HTML/CSS/JS, no build step).

```
index.html            # all content
404.html              # not-found page (uses root-absolute /assets paths)
assets/css/style.css  # styles (light + dark mode)
assets/js/main.js     # mobile menu, active-section highlight
assets/js/vecspace.js # hero demo: beam search on a proximity graph (canvas)
assets/js/papers-sql.js # SQL console over the publication list
assets/favicon.svg
assets/profile.jpg    # profile photo
assets/cv.pdf         # CV (built from cv/cv.html by cv/build.sh)
```

## Adding a paper

Copy a `<li class="pub" ...>` block in `index.html` and set its `data-venue`, `data-year`,
`data-track` (`main`/`workshop`), `data-first` (`true`/`false`) and `data-keywords`: the SQL console reads these.

## Preview locally

```bash
python3 -m http.server 8000
# open http://localhost:8000
```

## Deploy (GitHub Pages)

1. Create a repo named `<github-username>.github.io`.
2. Push the contents of this folder to the `main` branch.
3. Settings → Pages → Source: `main` / root. The site is served at `https://<github-username>.github.io`.

Note: `404.html` links to `/assets/...`, which works for a user site (`<github-username>.github.io`).
For a project site served under a sub-path, change those links to include the sub-path.

## Before going public

- [ ] Confirm the TRACE paper's final ICLR 2027 decision is public before deploying (it was still a submission on OpenReview)
- [ ] Confirm ICLR 2027 venue for Dynin-Omni and Omni-StoryBench (arXiv pages do not mention it yet)
- [ ] Add Code / BibTeX links where available (DBLP gives exact BibTeX)

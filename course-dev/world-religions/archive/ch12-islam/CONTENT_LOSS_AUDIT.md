# Ch12 Islam: archive and content-loss audit (2026-12-05)

Islam (Ch. 12) was locked by Steven on 2026-12-05. The decks moved from `public/drafts/ch12-islam/` to `public/the_lyceum/world-religions/ch12-islam/`, and the five background essays moved to `public/phil-210/background_essays/`.

## What is archived here (versions superseded by the image pass and the move)
- `rel210-ch12-lecture{2,3,5}-*_pre-images_20261205.html`: the committed (d20dad4) L2, L3, L5 decks before the image build.
- `rel210-ch12-l2-madrasa-courtyard_pre-blanking_20261205.webp`: the madrasa image before the book lettering was painted out.
- `ch12-islam-unit-index_pre-move_20261205.html` and `islam-2026-five-lecture-manifest_pre-move_20261205.json`: the unit guide and manifest before their paths were updated.
- `drafts-index_pre-ch12-removal_20261205.html`: the drafts landing page with the Islam card (the card was removed; the page stays for the other drafts).

L1 and L4 decks and all five essays are unchanged apart from link paths, so their prior versions are in git history only (commit d20dad4 and earlier).

## No older Islam decks or essays existed to retire
Searched the whole repo: the only other Islam material is `the_lyceum/world-religions/ch12-islam/Ch12-Islam.pdf` (textbook chapter PDF, still linked from the course index) and `phil-210/powerpoint_pdfs/(REL 210 World Religions) Ch. 12 Islam.{pdf,pptx}` (publisher slides, kept like every other chapter's). Neither is a Reveal deck replaced by these, so both were left in place.

## Audit (new vs. committed d20dad4)
- Slides: L1 28, L2 29, L3 32, L4 27, L5 36. Same count and same slide-ID sequence in every deck.
- Notes blocks: same count per slide. L1 and L4 notes are byte-identical. In L2, L3 and L5 every old notes paragraph is still present verbatim, except six "Image:" credit paragraphs that were intentionally rewritten because the image was replaced: L2 N (books painted out), L2 W (Blue Mosque photo replaced by the Pew map), L2 X (expansion map redrawn), L5 N (same map), L5 P (dervish still), L5 X (no image before, now the FGM map).
- Decks L1 and L4: identical to HEAD apart from the essay link paths.
- Essays: identical to HEAD apart from link paths (deck and unit-guide links made root-absolute).
- Images: all 79 previously tracked image files are present at the new location, byte-identical except `rel210-ch12-l2-madrasa-courtyard.webp` (intentional; original archived here). 28 new image files added; 107 total in `ch12-islam/images/`. The 76 images the essays use are also copied to `phil-210/background_essays/images/` (git stores identical blobs once).
- Result: no content lost.

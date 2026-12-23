# Home page redesign: build plan

**Status:** built and live since 23 December 2026 (commit `267191d`).
**Design:** `Cinema Gate home.figcraft` and its HTML prototype.

## Goal

Replace the plain top ten list with ten "gates". One gate is open on its film's still, and that film's colour lights the page.

The page still shows only search and "Top rated on TMDB". Member reviews and ratings stay on film pages.

## What changes on screen

| Part | Now | New |
|---|---|---|
| Headline | Film reviews and ratings | What did you just watch? |
| Intro | See what members thought, then rate the films you've watched. | Find it, rate it, and read what other members thought. |
| Search | Field and button side by side | One larger bar with the button inside |
| Top ten | Rows with small posters | Ten gates with wide stills |
| Background | Flat dark | Blurred still of the open film |

The header links, footer, browser tab title and "Ask Marquee" button stay as they are.

## How the gates behave

| Situation | Behaviour |
|---|---|
| Page loads | Film 1 is open |
| Mouse | Hovering for 100 ms opens a gate, which slides in 450 ms |
| Touch | Tapping a closed gate opens it |
| Keyboard | Tab moves between gates; Enter or Space opens one |
| Open gate | The title and "Rate this film" both go to the film's page |
| Reduced motion | Gates switch at once, without sliding |

One gate is always open.

## Layout

| Screen | Gates |
|---|---|
| 1024 px and wider | Side by side, up to 1600 px in total. Closed: 52 to 68 px wide. Height: 420 to 560 px, depending on the window |
| Under 1024 px | Stacked. Closed: at least 60 px high. Open: 340 px high |

## Build steps

### 1. Add the wide still to the home data
- `src/types/cinema.ts`: add `backdropUrl` to `HomeResponse.topRated` only. `HomeFilm` is also used for member reviews, so it stays the same.
- `src/server/home.ts`: pass `backdropUrl` through. `browseMovies` already returns it, so there are no extra TMDB requests.

**Done when:** `/api/home` returns a still for each film, or `null` if TMDB has none.

### 2. Build the gates
- New `src/components/FilmGates.tsx`: an ordered list that remembers which gate is open.
- Each closed gate is a real button with `aria-expanded`, named with the film's rank and title.
- `src/index.css`: gate sizes, sliding, shading and the stacked layout.
- The still keeps its size while the gate moves, so the picture never stretches.

**Done when:** mouse, touch and keyboard all work as in the table above.

### 3. Add the light behind the page
- A small copy of the open film's still, blurred and darkened, which fades when the film changes.
- It is decoration only, so screen readers skip it.

**Done when:** text stays readable (contrast of at least 4.5:1) on the brightest stills.

### 4. Update the page
- `src/components/HomeView.tsx`: new headline, intro, search bar and gates. Remove the old list code.
- Keep the current error message, "Try Again" button and Back behaviour.
- Give the loading state the same size as the gates, so the page doesn't jump.

**Done when:** loading, error, empty and normal states all look right.

### 5. Test
- Update `tests/core.test.ts` and `tests/resilience.test.ts` for the new field.
- Update `tests/browser/site.spec.ts` for the new headline, and add checks for hover, tap, keyboard and a film with no still.
- Run `npm run lint`, `npm test` and `npm run test:browser` (desktop and phone).
- Check 390, 768, 1024, 1280, 1440 and 1920 px by eye, with no console errors.

### 6. Preview, then release
1. Build on a local branch, `home-page-gates`, and show it to you.
2. After your yes: push, open a PR, and wait for its checks to pass.
3. Merge to `main`, which updates the live site, then check the live page.

**To undo:** revert the PR. No stored data changes.

## Risks

| Risk | Answer |
|---|---|
| The top ten changes, so stills can't be cropped by hand | Use one crop position that suits most stills, and check the current ten |
| A film has no still | Use its poster; with no poster either, show a plain dark gate with the title |
| Ten large images slow the page | Load film 1 first at full size, the others smaller, and wait to load those off screen on phones |
| Long titles | Closed: shorten with "…" if needed, keeping the full name for screen readers. Open: up to three lines |
| "Ask Marquee" covers a button | "Rate this film" sits on the left, away from it |

No new packages or security-policy changes are needed.

## Your decisions

1. **Headline:** use "What did you just watch?" *Recommended: yes. It leads straight into search.*
2. **Sign In button:** the design makes it quieter so that Search stands out, but the header is shared, so every page would change. *Recommended: keep it amber for now.*

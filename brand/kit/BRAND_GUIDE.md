# Loafer brand guide

## 1. Brand foundation

**Name:** Loafer  
**Endorsement:** by alec.shoes  
**Category:** privacy-focused, spatial Chromium browser  
**Recommended descriptor:** A calm, spatial browser built for privacy.  
**Primary tagline:** One browser. Everything in its place.

Loafer should feel like a browser that belongs to the person using it. It combines spatial organization and a calm interface with clear, honest privacy controls. It is not presented as a militant security tool, an anonymous network, or an adversarial hacker product.

### Brand promise

Loafer helps people move through the web with less noise, less tracking, and more control.

### Brand pillars

1. **Calm by design** — fewer interruptions, clear hierarchy, gentle movement.
2. **Private by default** — protection is understandable and active without constant configuration.
3. **Spatially organized** — tabs and contexts behave like places, not an endless strip.
4. **Honest and legible** — explain what is blocked, stored, synced, and shared in plain language.
5. **Personal, not invasive** — personalization should happen locally wherever practical.

## 2. Positioning

### One sentence

Loafer is a calm, spatial Chromium browser that gives people modern organization without turning their browsing habits into a business model.

### Short product description

Loafer brings spaces, focused workflows, and a quieter interface to Chromium, with privacy controls that are on by default and easy to understand.

### Audience

- People who appreciate Arc-style spatial organization but want stronger privacy principles.
- Mac-first creative and technical users who value polish without complexity.
- Privacy-conscious users who find conventional security products intimidating or visually aggressive.
- People who want Chromium compatibility without a Google-centered product experience.

### Competitive personality

Loafer is calmer than a productivity browser, warmer than a security browser, and more explicit about privacy than a mainstream browser.

## 3. Naming architecture

- Use **Loafer** as the product name in interfaces, app stores, installers, and ordinary conversation.
- Use **Loafer by alec.shoes** as the endorsed lockup on the website, press material, About screen, and repository description.
- Prefer `loafer.alec.shoes` for the product site if available within the existing domain.
- Use `loafer-browser` where a generic technical identifier is required.
- Do not write `Loafer Browser` as the primary brand name; use it only when category clarity is necessary.

## 4. Logo concept

The Loafer mark is an asymmetric closed arch. Its low pointed entry suggests forward movement and a loafer profile; its rising curve feels relaxed rather than fast or aggressive; its protected interior suggests a private space. The mark deliberately avoids shields, locks, eyes, fingerprints, and Chromium-like circular forms.

The production silhouette, wordmark, tile proportions, and colors are traced from the approved Moonlit Blue source in `reference/approved-moonlit-blue.png`. Do not substitute an approximate arch or recreate the wordmark with live text. Use `svg/loafer-lockup-approved.svg` whenever the original stacked composition is required.

### Primary forms

1. **App icon** — Calm Blue arch on a Moonlit Navy tile.
2. **Horizontal lockup** — app icon followed by the lowercase wordmark.
3. **Stacked lockup** — app icon above the lowercase wordmark.
4. **Standalone mark** — use when Loafer is already identified by context.
5. **One-color mark** — use for embossing, small interface glyphs, and constrained printing.
6. **Approved reference lockup** — use for launch artwork and presentations that should reproduce the selected composition exactly.

### Clear space

Maintain clear space equal to at least one quarter of the mark's height around the standalone mark. For lockups, use the height of the wordmark's lowercase `o` as the minimum surrounding clear space.

### Minimum sizes

- App icon: use the micro master at 16–32 px.
- Standard arch mark: minimum 32 px high in digital use.
- Horizontal lockup: minimum 140 px wide.
- Stacked lockup: minimum 96 px wide.
- Do not use the full wordmark inside an app icon or favicon.

### Do not

- Rotate, mirror, stretch, or close the pointed lower-left detail.
- Replace the asymmetrical arch with a generic triangle or shoe outline.
- Add a lock, shield, eye, incognito hat, fingerprint, or Chromium swirl.
- Put the mark inside an additional circle.
- Add gradients or glossy highlights to the production logo.
- Place the Calm Blue mark on a background without sufficient contrast.

## 5. Color system

### Primary palette

| Token | Hex | Role |
|---|---:|---|
| Moonlit Navy | `#1C314E` | App tile, primary dark surface, headings, wordmark |
| Calm Blue | `#93C2DE` | Logo mark, selected states, calm emphasis |
| Mist | `#F2F5F8` | Primary light background, cards, spacious UI surfaces |
| Ink | `#101A2A` | Body text and high-contrast dark UI |
| White | `#FFFFFF` | High-contrast reverse text and clean surfaces |

### Accessibility

- Calm Blue on Moonlit Navy: **6.89:1** contrast.
- Mist on Moonlit Navy: **12.00:1** contrast.
- Moonlit Navy on Mist: **12.00:1** contrast.
- Ink on Mist: **15.95:1** contrast.

These combinations meet WCAG AA for normal text. Calm Blue should not be used for small text on Mist; use Moonlit Navy or Ink instead.

### Suggested functional colors

Functional colors should remain separate from the logo palette:

- Success: `#2F7D6A`
- Warning: `#A66A1F`
- Error: `#A74655`
- Information: `#356A9A`

Use them sparingly, primarily for status communication.

## 6. Typography

### Brand/display

Use **Avenir Next Rounded** where licensed and available. **Manrope** is the recommended cross-platform alternative. Use medium or semibold weight, lowercase-friendly spacing, and restrained negative tracking for short headings.

These typefaces are for headings and supporting copy only. The `loafer` logo lettering is custom approved artwork supplied as vector outlines and must not be reset in a font.

### Product interface

Use **Inter** or the native system UI stack. The interface should feel fast and familiar; the brand personality comes from spacing, color, and motion rather than an unusual UI typeface.

### Technical text

Use **SF Mono**, **Consolas**, or a platform monospace fallback for URLs, certificate data, privacy logs, and developer-facing information.

### Case and punctuation

- Product name: `Loafer`
- Wordmark: `loafer`
- Use sentence case in navigation and settings.
- Avoid all-caps headings except for tiny metadata labels.
- Prefer short sentences and contractions where they sound natural.

## 7. Layout and shape language

- Use generous negative space and avoid dense card walls.
- Base layouts on soft rounded rectangles, not circles.
- Standard radii, as the product draws them: 7 px for small buttons and menu items, 10 px for rows, the page card and menus, 12 px for the Settings window and its cards (docs/design.md).
- Selected areas can use a Calm Blue tint over Mist.
- Keep dividers subtle; spacing should establish hierarchy before borders do.
- Sidebars and spaces should feel anchored and stable rather than floating excessively.

## 8. Iconography

- Use simple, rounded line icons with consistent optical weight.
- Prefer one clear metaphor per icon.
- Use filled icons only for active or privacy-protection states.
- Interface icons must remain recognizable at 16 px.
- Privacy icons should describe the actual action: blocked tracker, cleared data, local-only storage, expired permission.

## 9. Motion

Motion should communicate continuity and location.

- Fast feedback: 150 ms.
- Standard panel or space transition: 180–200 ms (the peek 180, a space swipe settling 200).
- Ease out: ease-out cubic, `cubic-bezier(.33, 1, .68, 1)` (docs/design.md).
- Panels slide short distances and settle without bounce.
- Avoid elastic, springy, or celebratory motion for routine browsing actions.
- Respect reduced-motion settings everywhere.

## 10. Photography and illustration

If editorial imagery is used, choose quiet natural light, real materials, restrained color, and uncluttered compositions. Avoid cyber-security stock imagery, neon code, masked figures, locks floating over laptops, and anonymous hooded silhouettes.

Illustrations should use broad shapes, clear negative space, and the Moonlit palette. They may reference rooms, paths, shelves, or calm movement, but should not turn the shoe metaphor into a mascot system.

## 11. Voice and tone

### Voice attributes

- Calm
- Direct
- Honest
- Human
- Quietly confident

### Writing principles

1. Say what happened before explaining why.
2. Use ordinary words for privacy and security.
3. Do not frighten people into enabling protection.
4. Never overclaim anonymity or perfect protection.
5. Separate what Loafer blocks from what a site can still observe.
6. Give one clear next action when the user needs to decide something.

### Preferred language

- “Blocked 4 trackers on this page.”
- “Stored only on this device.”
- “Sync is off.”
- “This permission expires when you close the tab.”
- “The site can still see your IP address.”
- “Clear this space's browsing data.”

### Avoid

- “You are completely anonymous.”
- “Military-grade privacy.”
- “Unhackable.”
- “Maximum protection enabled.”
- “Danger! Trackers detected!”
- Vague labels such as “smart protection” without an explanation.

## 12. Messaging system

### Primary website hero

**One browser. Everything in its place.**  
Loafer is a calm, spatial Chromium browser built for focus and privacy. Keep your tabs organized and your browsing habits under your control.

### Supporting messages

- **Spaces that stay out of your way.** Separate work, personal browsing, and projects without building another tab pile.
- **Privacy you can understand.** See what was blocked, what stays on your device, and when a site has permission to access something.
- **Chromium compatibility, rethought.** Keep the web compatibility you need in a browser designed around your attention rather than advertising.

### Short descriptions

- 50 characters: `A calm, spatial browser built for privacy.`
- 100 characters: `Loafer combines spatial organization, Chromium compatibility, and privacy controls that make sense.`

### Repository description

`A calm, spatial, privacy-focused Chromium browser by alec.shoes.`

## 13. Product-language examples

### First run

**Welcome to Loafer**  
Bring your bookmarks and passwords with you, or start with a clean space. Nothing is imported until you choose it.

### Privacy panel

**Protection on this page**  
Loafer blocked 4 trackers. No permissions are currently active.

### Sync

**Sync is off**  
Your spaces, history, and settings stay on this device. Turn on encrypted sync when you want them elsewhere.

### Permission request

**Allow microphone access?**  
Choose whether this site can use your microphone once, until the tab closes, or every time you visit.

### Clear data

**Clear this space's browsing data?**  
This removes its history, cookies, and cached files from this device. Bookmarks remain.

## 14. Feature naming

Keep feature names ordinary and descriptive:

- Spaces
- Profiles
- Split view
- Pinned tabs
- Quiet mode
- Protection
- Site permissions
- Local data
- Encrypted sync

Avoid turning every function into a shoe pun. The Loafer name supplies enough personality on its own.

## 15. Brand governance checklist

Before publishing a new asset or screen, check:

- Is the approved asymmetric arch used without distortion?
- Does the color combination meet contrast requirements?
- Is the interface calmer after this addition?
- Does the copy state what Loafer actually does?
- Are privacy limitations described honestly?
- Is there one clear action rather than several competing ones?
- Does the design still work at small desktop-browser sizes?

## 16. Recommended launch identity

- Product name: **Loafer**
- Endorsed name: **Loafer by alec.shoes**
- Primary tagline: **One browser. Everything in its place.**
- App icon: Moonlit Navy tile with Calm Blue asymmetric arch.
- Website background: Mist.
- Primary button: Moonlit Navy with white text.
- Selected state: Calm Blue tint with Moonlit Navy text.
- Product screenshots: spacious, lightly framed, and free of exaggerated glow or device mockups.

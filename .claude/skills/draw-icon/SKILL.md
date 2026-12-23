---
name: draw-icon
description: Use when an icon is added, changed or drawn for Anukri, when a button or page needs an icon that src/components/icons does not have, or when an SVG from a vector app must become an app icon.
---

# Draw an icon for Anukri

Read `docs/design/icons.md` first. It has all the rules; this is only the order of work.

1. Look for an icon that already fits in `src/components/icons/index.tsx`. Reuse it if you can.
2. Read two or three icons of the same family, for example `Search.tsx` and `Eye.tsx`, and copy their proportions.
3. Say in one line what the icon hints at, and which one part is soft. Then draw it.
4. Write `src/components/icons/<Name>.tsx` with `icon()` and `soft` from `./base`, and add its line to `index.tsx`. If you start from an SVG file, follow "From a vector app to the code" in the guide.
5. Run `npm run icons`, then `npm run check`.
6. Look at a rendered picture of it at 16 px and large, beside its family. Code that looks right is not proof. Go through the list at the end of the guide, and fix what is off.

Never take a path from another icon set, and never change `base.tsx` to make one icon fit.

# Icon guide

Anukri has its own icons.
They are minimal, a little round, and calm.
An icon hints at a thing. It does not have to draw it exactly.

All icons are in `src/components/icons/`, one file for each icon.

| File | For |
|---|---|
| [icon-guide.svg](icons/icon-guide.svg) | The rules in pictures, and every icon as a named group. Open it in a vector app to copy from. |
| [icon-template.svg](icons/icon-template.svg) | An empty start for a new icon: the box, the guide lines, and a layer for lines and one for the soft shape. |

`icon-guide.svg` is made from the code by `npm run icons`. Do not change it by hand.

## Use an icon

```tsx
import { Search } from '@/components/icons';

<Search className="size-4 text-muted-foreground" />
```

- Always import from `@/components/icons`, never from the icon's own file.
- Set the size with `size-*` and the colour with `text-*`.
- An icon is hidden from screen readers. A button with only an icon needs an `aria-label`.

## Add an icon

1. Look in `index.tsx` first. An icon that is there may already fit.
2. Make a file with the name of the icon, for example `Bell.tsx`:

   ```tsx
   import { icon, soft } from './base';

   export const Bell = icon(
     <>
       <path d="M7 15.5V11c0-3 2-5.2 5-5.2s5 2.2 5 5.2v4.5M5.5 15.5h13" />
       <circle cx="12" cy="18.3" r="1.6" {...soft} />
     </>,
   );
   ```

3. Add one line to `index.tsx`, in the group where it belongs:

   ```tsx
   export { Bell } from './Bell';
   ```

4. Run `npm run icons`, so the new icon is in `icon-guide.svg` too.
5. Run `npm run check`. It fails if an icon is not in `index.tsx` or in the guide, or if it sets its own colour or line.
6. Look at it in the app at 16 px, in light and in dark mode, next to other icons.

## From a vector app to the code

1. Open `icon-template.svg` in Figma, Illustrator, Inkscape or another vector app. Its search icon is an example: delete it.
2. Draw on the 24 x 24 box, with the lines in `lines` and the soft shape in `soft`.
3. Keep the lines as lines. Do not turn them into outlines ("outline stroke", "expand"), or the line width is lost.
4. Hide the guides, and export as SVG.
5. Copy only the shapes (`path`, `circle`, `rect`) into a new icon file.
   Remove `fill`, `stroke`, `stroke-width`, `style`, `class`, `id` and `transform`: `icon()` sets the look.
   If there is a `transform`, apply it in the app first and export again.
6. Put `{...soft}` on the soft shape, and round numbers to one decimal.

An agent can do steps 5 and 6: give it the SVG file, and ask for an Anukri icon.

## For agents

The order of work is in `.claude/skills/draw-icon/SKILL.md`, and this page has the rules.
Claude Code finds it by itself. `AGENTS.md` points other agents to it.

## The rules of the drawing

`icon()` in `base.tsx` sets the box, the line and the colour. Do not set them again in an icon.

| Part | Rule |
|---|---|
| Box | 24 x 24. Keep the drawing between about 4 and 20, so there is air around it. |
| Line | 1.6 wide, with round ends and round joins. One width everywhere. |
| Corners | As round as the shape allows. A box of 14 to 16 wide has `rx` 4 to 4.6. A small bar is a full pill: `rx` is half its height. |
| Curves | Prefer a soft curve to a sharp angle. Even the chevrons and arrows bend a little. |
| Soft shape | At most one main filled shape, with `{...soft}`. It shows where to look. |
| Colour | Only `currentColor`. Never a fixed colour. |
| Detail | Two to four shapes. If it is not clear at 16 px, take something away. |

### The soft shape

- Give one to an icon that stands for a thing or a place, such as Notes, Search or Folder.
- Leave it out of a small sign, such as a chevron, an arrow, a tick or a cross.
- It is a simple circle or pill. It can stand alone, or have the same outline around it.
- A few icons repeat it, because the thing itself comes in pairs, such as Quote and Settings.
- Put it before the lines, when a line crosses it, so the line stays clear.

### Shared shapes

Icons of one family use the same base shape, from `base.tsx`:

| Shape | For |
|---|---|
| `PAGE` | files and documents |
| `FOLDER` | folders |
| `RING` | round notes and signs, such as Info and Clock |
| `BUBBLE` | chats |
| `SHIELD` | permission and safety |

Use the shared shape for a new icon of that family, and change only what is inside it.
Add a new shared shape when a second icon needs it, not before.

## Names

- Use a plain name for a common thing: `Search`, `Folder`, `Copy`.
- End with `Icon` when it stands for a part of Anukri: `WorkspaceIcon`, `MemoryIcon`.
- The file and the icon have the same name.
- Some names, such as `Trash2`, come from the Lucide set that was here before. The drawings do not.

## Do not

- Copy an icon from another set, or mix one in. Its line and corners will not match.
- Use sharp corners, thin details, gradients or shadows.
- Put letters in an icon, except the T that stands for a text type.
- Animate an icon. `PanelIcon` is the one exception: it moves when its button is hovered, and has its own `svg` for that.

## Check a new icon

- [ ] Clear at 16 px.
- [ ] As heavy as the icons beside it: not darker, not lighter.
- [ ] Sits in the middle by eye, not only by numbers.
- [ ] Good in light and in dark mode.
- [ ] Feels calm. If it looks like a warning, it must be one.

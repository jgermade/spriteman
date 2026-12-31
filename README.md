# spritemotion

## Export formats

| Content | Formats |
| --- | --- |
| Selected frame | SVG, ICO |
| Active animation | Animated SVG, Lottie JSON, Windows ANI |
| Complete editable project | Spritemotion JSON |

SVG and Lottie output compact adjacent same-color pixels into horizontal vector runs.
ICO files embed a lossless PNG, and ANI files use the Windows RIFF/ACON container with
one embedded ICO frame per animation frame.


## Animating a character made of sprites

Each layer is a sprite: the head, the sword, one per limb segment, an effect.

1. Draw every sprite on its own layer, in place.
2. Pick the **joint** tool and click where each sprite turns, starting with the torso. The
   others attach to the sprite underneath; change it with *Attached to*, or choose
   *Nothing* for an independent sprite.
3. Set the number of frames, go to a frame and pose by dragging: **rotate**, **move**, or
   **reach** (drag a foot or hand and the whole limb bends). Frames in between are filled in.
4. Save work with *Copy pose* / *Paste swapped* (the second half of a run cycle; with *Keep holds*, of a climb),
   *Cycle*, *Follow-through* (hair, capes) and *New drawing* (turns, smears).
5. For a character seen from the front, turn on *Symmetry*: posing `arm_l` also poses `arm_r`,
   mirrored. *Copy to other side* does it once, for a whole limb. Sprites are paired by name.

Painting on any frame retouches the sprite everywhere it is used.

![Example built through the UI](examples/wanderer.gif)

`examples/wanderer.spritemotion.json` was made only with mouse and keyboard by
`scripts/ui-character.mjs`, which also counts the actions
and estimates what they would cost a person (`VIEWPORT=1440x800` for a laptop, `HANDS=mouse`
without shortcuts, `HANDS=held`
without the menu next to the pointer, `HANDS=keys` without held modifiers either). It needs Playwright and
`npx vite --port 3111` running.

### Around the canvas

Tools and the two colours are on the left, the options of the active tool above, and layers,
palette and rig on the right. Keys held down borrow another tool, as in Aseprite and Clip
Studio Paint; the corner of the canvas shows what they do with the active one, and `?` lists
every shortcut.

| Held | Anywhere | While drawing a shape | Selecting | Posing |
| --- | --- | --- | --- | --- |
| `Space` | pan | move the shape | | |
| `Ctrl` `Space` | zoom (click, `Alt` click, or drag) | | | |
| `Alt` | pick a colour (right button: second colour) | | | |
| `Ctrl` | move the layer under the pointer | from the centre | move what is selected | |
| `Shift` | pencil: straight line from the last point, with `Ctrl` at even angles | regular | add (`Alt` too: take away) | steps of 15 degrees, or one axis |
| `Ctrl` `Alt` | drag to change the brush size | | | |

`W` opens the colours of the drawing and the layers next to the pointer. It closes after a
pick; held down, it stays for picking a layer and a colour in one go. By touch, the palette button on
the corner of the canvas opens it.

`Ctrl J`, or the button on its row, duplicates a layer with what hangs from it, joints and poses
included. A picture shows the result: drag it to place the copy. For a name with a side, such as
`arm_near`, it offers the other one, behind and in darker colours.

`Z` comes closer to what is drawn on the frame, or to the selection if there is one, and again goes
back to the whole canvas. The canvas can have any size from 4 to 256 pixels on each side: *Other
size…*, at the end of the list, takes `128 x 64`, or one number for a square.

The list next to *Play* looks at the animation slower or faster, from ×0.1 to ×5. It is only for looking:
the speed of the project is the one of the top bar, in frames per second, which is saved and exported.

### Trails, dust and other effects

An effect is one more sprite, attached to nothing. Leave its first drawing empty, then add
its drawings **from the last frame to the first**, so each *New drawing* starts blank.

For afterimages, *Leave a trail* does it: the active sprite and whatever hangs from it leave their
silhouette behind for some frames, going from the left colour to the right one. Pick the torso
for the whole character, or just the sword. The trail is a layer that can be painted like any other.
For something that swings, such as a sword or a leg, choose *Arc of the swing*: the area it
sweeps, wide next to it and thinner the older it gets. For a tail, select the sprite of its tip.

When a character turns round, tick *Keep its size* on the head: it goes on turning and flipping with
the body, but does not get narrower with it.

To keep a foot flat on the floor, make it a sprite of its own hanging from the shin and tick *Keep its
angle*. Dragging it with *Reach* then bends the thigh and the shin, and the foot does not turn.
Afterwards the ‹ button replays them, for example to reuse the take-off dust on landing.

![Reference and copy made in the UI](examples/knight.gif)

`scripts/ui-knight.mjs` replicates a reference this way (`examples/knight.spritemotion.json`).
References, all CC0:
[Knight Hero Platformer Animation Pack](https://opengameart.org/content/knight-hero-platformer-animation-pack) by PixiVan,
[Pixel art sword slash effect](https://opengameart.org/content/pixel-art-sword-slash-effect) by tbbk and
[Dust Animation](https://opengameart.org/content/dust-animation).

## Drawing with a pen tablet

- Brushes: round, square, clean line (1 px, no double corners or tremor) and dither.
- Pressure changes the width, or the density when dithering. The chosen size is the maximum.
- The eraser end of the pen erases with any tool selected. The side button paints with the
  right colour. `[` and `]` change the brush size, so they can be assigned to tablet keys.
- While the pen is in use, touches are ignored, so the hand can rest on the screen.

### The animated logo

### Importing pictures

**Import PNG** (or dropping files on the editor) turns pictures into layers: a single picture, a
sprite sheet whose grid is detected, numbered files that become the frames of one layer per
animation, or loose pieces, one layer each, ready to be given joints.
Enlarged pixel art gets its original size back, large pictures are reduced, and the canvas grows
up to 256 × 256 when needed.

![Imported demon and its in-betweens](examples/demon.gif)

An imported sheet gets in-betweens in four steps: import it, place its joint, **Spread frames**
to make room, and **Fill the whole clip**. `scripts/ui-demon.mjs` does it with a demon by
[ansimuz](https://opengameart.org/content/gothicvania-patreons-collection) (CC0).

To draw an in-between by hand, the button with the dashed frame, below the canvas, adds a frame
between the current one and the next with only the pixels that are the same in both. What moves is
left empty, to be drawn.

A flat picture blends better in parts. The **lasso** moves what you draw around to another
layer, optionally one colour only, on every frame, and filling the gap it leaves.
`scripts/ui-demon-layers.mjs` separates the same demon into seven layers and
draws by hand what does not blend well (the wings and first flames of the turn, and both chains),
in 368 gestures, at least 19 minutes for a person who never misses:

![The demon in layers and its in-betweens](examples/demon-layers.gif)

![Original attack and the in-betweened one](examples/hero.gif)

`scripts/ui-hero.mjs` generates in-betweens: it traces the 6 frames of a CC0 attack by
[ansimuz](https://opengameart.org/content/gothicvania-patreons-collection) as separate sprites
and lets the editor fill the movement up to 21 frames (`examples/hero.spritemotion.json`),
in 602 gestures, at least 25 minutes for a person who never misses.
Rigid sprites are interpolated by their poses; for the ones that change shape, such as the cape,
**Fill in-betweens** creates the drawings between one shape and the next.

![The logo animated in the editor](examples/logo.gif)

`scripts/ui-logo.mjs` draws the icon as 11 sprites and animates it through the UI: idle,
intro, jacks, wheel and wave (`examples/logo.spritemotion.json`).

![A small fox standing, turning round, climbing and dashing with afterimages](examples/climber.gif)

`scripts/ui-climber.mjs` draws an original character as 12 sprites and animates it through the
UI: idle, a dash with afterimages, turning round through the front, and climbing
(`examples/climber.spritemotion.json`; the wall is only in the picture). 352 gestures, at least
13 and a half minutes.

![A purple drake breathing, walking on four legs, slamming its tail and breathing fire](examples/drake.gif)

`scripts/ui-drake.mjs` draws a four-legged drake as 22 sprites, with a tail of four pieces, and
animates it through the UI: idle, walk, tail slam and fire (`examples/drake.spritemotion.json`).
559 gestures, at least 21 minutes. The far legs are copies of the near ones, and the feet keep their
angle. Limbs bend to the side they are drawn with, and poses are mirrored between `near` and `far`
before `front` and `back`, so `leg_front_near` swaps with `leg_front_far`.

## Animations of different sizes

All the animations of a project share one canvas, as large as the biggest one needs. The
**anchor** is the point the character stands on: click it on the canvas or use *To feet*.

*Export > PNG + JSON* writes one sheet per animation, trimmed to its own size. To place a
frame, draw it at `position - anchor`; the character then stays still between animations.
`columns`, `frame_width` and `frame_height` locate frame `i` on its sheet.

Changing the canvas size moves the artwork with the anchor, and asks before cropping it.

The welcome screen plays these sheets: `src/assets/logo/` is the unzipped *PNG + JSON* export
of `examples/logo.spritemotion.json`. To change the animated logo, edit that project and
export it again.

## Sharing an animation

*Export > Active animation > GIF* enlarges it in whole steps, so pixels stay sharp, with a
transparent or solid background. Use a solid one if the artwork has light effects: they
disappear on white pages.

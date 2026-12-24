# Touch controls

Asked for by the owner once the engine was live: Quake playable on a phone. The first plan left
touch out because engine-specs only has console pads, a cross and some buttons. A first-person game
needs to move and to look at once, so the controls are the app's own.

- **Left**: a stick that appears under the thumb. Analog: how far is how fast.
- **Right**: dragging anywhere looks around. Fire can be held and dragged at once.
- **Buttons**: fire, jump (and swim up), next and previous weapon, pause.
- On its side the controls lie over the picture; upright the picture is above them.
- The rules of engine-specs' `UX.md`, "Touch", for everything else.

Risks: only emulated touch can be tested here, no real phone, and no Safari.

```mermaid
gantt
    title Touch controls
    dateFormat YYYY-MM-DD
    section qwasm
    Engine, SDK and app   :a1, 2026-12-24, 1d
    Try on real phones    :a2, after a1, 1d
    Release               :a3, after a2, 1d
    section play.germade
    Take the new version  :b1, after a3, 1d
```

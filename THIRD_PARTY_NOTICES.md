# Third-party notices

`qwasm.wasm` and `qwasm.js` are **Quake** (WinQuake) compiled to WebAssembly, under the GNU General
Public License, version 2 or later: see [LICENSE](LICENSE). They contain:

| Component | Version | Licence | Where it comes from |
| --- | --- | --- | --- |
| Quake, by id Software | WinQuake 1.09 | GPL-2.0-or-later | through Qwasm |
| Qwasm, by Gregory Maynard-Hoare | `f56b5e71e4be` | GPL-2.0-or-later | <https://github.com/GMH-Code/Qwasm>, fetched by `scripts/build.sh` |
| SDL2 | 2.32.10 | zlib | Emscripten's `sdl2` port |
| Emscripten runtime | 6.0.2 | MIT | the `emscripten/emsdk` image |
| musl | bundled with Emscripten | MIT | Emscripten's libc |

`engine-specs.js` is [@wasm-gaming/engine-specs](https://github.com/wasm-gaming/engine-specs).

The complete source of the binary is that revision of Qwasm plus the `patches/` and `engine/` of
<https://github.com/wasm-gaming/qwasm>, at the tag of the same version.

No game data is included. Quake is a trademark of id Software, which has no part in this project.
[LibreQuake](https://github.com/lavenderdotpet/LibreQuake) is downloaded to run the tests, and
is not distributed.

## Quake

Copyright (C) 1996-1997 Id Software, Inc.

## SDL2 (zlib licence)

```
Copyright (C) 1997-2025 Sam Lantinga <slouken@libsdl.org>
  
This software is provided 'as-is', without any express or implied
warranty.  In no event will the authors be held liable for any damages
arising from the use of this software.

Permission is granted to anyone to use this software for any purpose,
including commercial applications, and to alter it and redistribute it
freely, subject to the following restrictions:
  
1. The origin of this software must not be misrepresented; you must not
   claim that you wrote the original software. If you use this software
   in a product, an acknowledgment in the product documentation would be
   appreciated but is not required. 
2. Altered source versions must be plainly marked as such, and must not be
   misrepresented as being the original software.
3. This notice may not be removed or altered from any source distribution.
```

## Emscripten (MIT licence)

```
Copyright (c) 2010-2014 Emscripten authors, see AUTHORS file.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```

## musl (MIT licence)

```
Copyright © 2005-2020 Rich Felker, et al.

Permission is hereby granted, free of charge, to any person obtaining
a copy of this software and associated documentation files (the
"Software"), to deal in the Software without restriction, including
without limitation the rights to use, copy, modify, merge, publish,
distribute, sublicense, and/or sell copies of the Software, and to
permit persons to whom the Software is furnished to do so, subject to
the following conditions:

The above copyright notice and this permission notice shall be
included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT.
IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY
CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT,
TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE
SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
```

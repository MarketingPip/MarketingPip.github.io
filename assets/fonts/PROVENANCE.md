# Embedded editorial fonts

These SIL Open Font License 1.1 derivatives are based on the exact Latin Google Fonts files loaded by the profile's original HTML (commit `3acb32ec355073048bdff859df0427025f45a52f`). No alternative typeface was introduced. The family names were changed for the modified assets; in particular, the Playfair Display license reserves its original family name.

| Asset | Source | Source SHA-256 | Asset SHA-256 | Bytes | Weight |
| --- | --- | --- | --- | ---: | --- |
| `jvv-site-sans.woff2` | [Inter v20](https://fonts.gstatic.com/s/inter/v20/UcC73FwrK3iLTeHuS_nVMrMxCp50SjIa1ZL7.woff2) | `3100e775e8616cd2611beecfa23a4263d7037586789b43f035236a2e6fbd4c62` | `a48f6c7661f3d6801b29703e66c859d22d40cfb194a88c2ecce91b1016f8f6f1` | 30760 | 300–700 variable |
| `jvv-editorial-serif.woff2` | [Playfair Display v40 regular](https://fonts.gstatic.com/s/playfairdisplay/v40/nuFiD-vYSZviVYUb_rj3ij__anPXDTzYgA.woff2) | `e0c764a8e9e1cce92163c55bac4b2ad6cd4cf8c696ce2289ab5c41565e65b7e2` | `9cf742f6e602b59413e4e1b9155dda6054813c43d2d38984dbdd38b65d75b588` | 29488 | 400–700 variable |
| `jvv-editorial-serif-italic.woff2` | [Playfair Display v40 italic](https://fonts.gstatic.com/s/playfairdisplay/v40/nuFRD-vYSZviVYUb_rj3ij__anPXDTnCjmHKM4nYO7KN_qiTXtHA-Q.woff2) | `eabce94d4a69e439cd050755c31f9894ac8a78f93e58b063c6c01f370474e1de` | `f539f32abf59d57dd15128d7d212cccb712cc4a8806b77070ba3d00e1c37ca4f` | 17416 | 400 italic |

Total compressed WOFF2 size: 77,664 bytes. Coverage was deliberately preferred over a smaller subset limited to current page text. All three include printable ASCII, Western European Latin-1 accented letters, ©, ®, curly quotation marks, en/em dashes, bullet, ellipsis, euro sign, trademark sign and minus sign. A system fallback supplies unsupported scripts and symbols.

## Generation details

The source fonts are Inter Regular version 4.001 (variable) and Playfair Display Regular/Italic version 1.203. Using Python FontTools 4.61.1 and its WOFF2/Brotli support, the variable weight axes were restricted with `fontTools.varLib.instancer.instantiateVariableFont`: Inter `wght=(300, 400, 700)` and Playfair Display normal `wght=(400, 400, 700)`. Playfair Display italic is already a static 400 font.

The three files were then subset with `pyftsubset --flavor=woff2 --unicodes=U+0020-007E,U+00A0,U+00A9,U+00AB,U+00AE,U+00B0,U+00B7,U+00BB,U+00C0-00FF,U+0131,U+0152-0153,U+2000-206F,U+20AC,U+2122,U+2212,U+FFFD`. FontTools' standard shaping features and glyph hinting were retained. Coverage was verified by comparing each resulting Unicode character map with the original source, including the complete ASCII and Latin-1 letter ranges.

After subsetting, all applicable internal family, PostScript, unique, and variation-instance names were renamed to `JVV Site Sans` / `JVVSiteSans` and `JVV Editorial Serif` / `JVVEditorialSerif`, leaving copyright and licensing records intact. The build consumes the checked-in assets and requires no remote font retrieval or special font-generation dependencies.

The original license notices are in [Inter-OFL.txt](Inter-OFL.txt) and [Playfair-Display-OFL.txt](Playfair-Display-OFL.txt), sourced from the corresponding Google Fonts [Inter directory](https://github.com/google/fonts/tree/main/ofl/inter) and [Playfair Display directory](https://github.com/google/fonts/tree/main/ofl/playfairdisplay).

An independent outline comparison used FontTools `DecomposingRecordingPen` across every retained mapped glyph at Inter weights 300/400/500/600/700, Playfair normal weights 400/500/600/700, and italic 400: 1,890 glyph/weight pairs, zero outline path-structure differences, maximum coordinate delta below one source font design unit and maximum glyph advance delta below one unit (italic exact). Variable instancing introduces only normal design-unit rounding.

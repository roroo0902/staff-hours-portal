# Browser schedule reader dependencies

These files are served by the portal so that parsing requires no document uploads to an OCR provider. They are loaded on demand by `schedule-parser.mjs`.

| Runtime or data | Distribution | Included files |
| --- | --- | --- |
| [Mozilla PDF.js](https://github.com/mozilla/pdf.js) | `pdfjs-dist@5.4.624`, Apache-2.0 | `build/pdf.min.mjs`, `build/pdf.worker.min.mjs`, PDFJS-LICENSE |
| [Tesseract.js](https://github.com/naptha/tesseract.js) | `tesseract.js@7.0.0`, Apache-2.0 | Bundled ESM runtime, worker, third-party notices, TESSERACT-LICENSE.md |
| [Tesseract.js Core](https://github.com/naptha/tesseract.js-core) | `tesseract.js-core@7.0.0`, Apache-2.0 | Standalone non-SIMD LSTM WebAssembly wrapper, TESSERACT-CORE-LICENSE |
| [Traditional Chinese trained data](https://github.com/naptha/tessdata) | `@tesseract.js-data/chi_tra@1.0.0`, `4.0.0_best_int/chi_tra.traineddata.gz` | The npm distribution declares MIT; the upstream [Tesseract trained models](https://github.com/tesseract-ocr/tessdata_best) are licensed under Apache-2.0. |


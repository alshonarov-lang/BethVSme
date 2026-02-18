# Chess vs Elizabeth Harmon

Browser chess game with local `chess.js` rules and Stockfish AI in a Web Worker.

## Run

Direct `file://` opening may block Worker/WASM in some browsers. Recommended launch:

```bash
python3 -m http.server 8000
```

Then open:

- `http://localhost:8000`

## Notes

- Rules/legality are handled by `chess.min.js`.
- AI is handled by local Stockfish worker files in `engine/`.
- Difficulty controls engine `go movetime`:
  - Easy: ~160ms
  - Medium: ~420ms
  - Hard: ~1100ms

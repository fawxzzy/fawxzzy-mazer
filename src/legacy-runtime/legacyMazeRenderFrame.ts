// The frame the maze is actually drawn in: the layout's board rectangle pulled in by a small safe inset, with the tile size
// the maze then fits into it. MenuScene draws, hit-tests and places markers with this frame, and the HUD keep-out
// (render/hudKeepOutFootprint.ts) maps HUD rectangles to cells with it, so the two can never disagree about where a cell is
// (the layout's own tileSize / boardLeft / boardTop are up to 7 px away from where the cell is really drawn).

export interface LegacyMazeRenderFrame {
  boardLeft: number;
  boardTop: number;
  boardWidth: number;
  boardHeight: number;
  tileSize: number;
  safeInset: number;
}

export const LEGACY_BOARD_MAZE_SAFE_INSET_RATIO = 0.018;
export const LEGACY_BOARD_MAZE_SAFE_INSET_MIN = 4;
export const LEGACY_BOARD_MAZE_SAFE_INSET_MAX = 7;

const clampNumber = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

export const resolveLegacyMazeRenderFrameFor = (
  boardLeft: number,
  boardTop: number,
  boardWidth: number,
  boardHeight: number,
  mazeWidth: number,
  mazeHeight: number
): LegacyMazeRenderFrame => {
  const boardSize = Math.min(boardWidth, boardHeight);
  const safeInset = clampNumber(
    Math.round(boardSize * LEGACY_BOARD_MAZE_SAFE_INSET_RATIO),
    LEGACY_BOARD_MAZE_SAFE_INSET_MIN,
    LEGACY_BOARD_MAZE_SAFE_INSET_MAX
  );
  const renderWidth = Math.max(1, boardWidth - (safeInset * 2));
  const renderHeight = Math.max(1, boardHeight - (safeInset * 2));

  return {
    // Whole css px: the baked board is an Image, and Phaser (roundPixels) floors an Image's position, so a
    // fractional board origin put the board up to one css px away from the player, trail and markers.
    boardLeft: Math.round(boardLeft + safeInset),
    boardTop: Math.round(boardTop + safeInset),
    boardWidth: renderWidth,
    boardHeight: renderHeight,
    tileSize: Math.min(renderWidth / Math.max(1, mazeWidth), renderHeight / Math.max(1, mazeHeight)),
    safeInset
  };
};

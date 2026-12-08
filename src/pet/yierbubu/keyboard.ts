// Reference coordinates from YIERBUBU's original keyboard, used for its arm geometry.
export type Facing = 'left' | 'center' | 'right';

const deckWidth = 466;
const deckHeight = 141;
const projection = new DOMMatrix()
  .translate(328, 350)
  .scale(0.8)
  .multiply(new DOMMatrix([1, 0.047, -0.22, 0.78, 0, 0]))
  .translate(-deckWidth / 2, 0);

export const keyboardCenterX = projection.transformPoint({ x: deckWidth / 2, y: deckHeight / 2 }).x;
export const referenceAKey = (pressDepth: number) => projection.transformPoint({ x: 74, y: 64 + 4 * pressDepth });

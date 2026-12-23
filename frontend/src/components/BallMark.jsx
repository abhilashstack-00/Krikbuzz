import { ballMark } from '../live/matchView.js';

export function BallMark({ ball }) {
  const { mark, words, kind } = ballMark(ball);
  return (
    <span className={`ball ball-${kind}`}>
      <span aria-hidden="true">{mark}</span>
      <span className="sr-only">{words}</span>
    </span>
  );
}

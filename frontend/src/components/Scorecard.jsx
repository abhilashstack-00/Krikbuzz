// The full scorecard, with the innings that's on first. Every row has a name, sometimes a note, and
// the numbers. The column with the runs adds up to the total.

import { howOut, MAX_WICKETS } from '../../../backend/src/cricket/scorecard.mjs';
import { inningsCards } from '../live/matchView.js';
import { InningsSummary } from './InningsSummary.jsx';

// The short names every scorecard uses, and what a screen reader says instead.
const BATTING = { R: 'Runs', B: 'Balls', '4s': 'Fours', '6s': 'Sixes', SR: 'Strike rate' };
const BOWLING = { O: 'Overs', R: 'Runs', W: 'Wickets', wd: 'Wides', nb: 'No-balls', Econ: 'Runs an over' };

const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

function TableHead({ title, columns }) {
  return (
    <thead>
      <tr>
        <th scope="col">{title}</th>
        {Object.entries(columns).map(([short, full]) => (
          <th key={short} scope="col"><span aria-hidden="true">{short}</span><span className="sr-only">{full}</span></th>
        ))}
      </tr>
    </thead>
  );
}

// className is 'is-on' for the players who are in the middle right now, and 'is-total' for the last row.
function Row({ name, note, className, children }) {
  return (
    <tr className={className}>
      <th scope="row"><span className="name">{name}</span> {note && <span className="note">{note}</span>}</th>
      {children}
    </tr>
  );
}

function Batting({ card, players }) {
  const { wides, noballs, total } = card.extras;
  const lastName = (id) => players[id].split(' ').at(-1);
  const status = ({ out }) => {
    if (out) return howOut(out.kind, lastName(out.bowler));
    return card.isOn ? 'batting' : 'not out';
  };
  return (
    <table>
      <TableHead title="Batting" columns={BATTING} />
      <tbody>
        {card.batters.map((b) => (
          <Row key={b.id} name={players[b.id]} note={status(b)} className={card.isOn && !b.out ? 'is-on' : undefined}>
            <td><b>{b.runs}</b></td>
            <td>{b.balls}</td>
            <td>{b.fours}</td>
            <td>{b.sixes}</td>
            <td>{b.balls > 0 && b.strikeRate.toFixed(1)}</td>
          </Row>
        ))}
        <Row name="Extras" note={`${count(wides, 'wide')}, ${count(noballs, 'no-ball')}`}>
          <td><b>{total}</b></td>
          <td colSpan={4} />
        </Row>
        <Row className="is-total" name="Total" note={`${card.wickets === MAX_WICKETS ? 'all out' : count(card.wickets, 'wicket')} in ${card.overs} overs`}>
          <td><b>{card.runs}</b></td>
          <td colSpan={4}>{card.legalBalls > 0 && `${card.runRate.toFixed(2)} an over`}</td>
        </Row>
      </tbody>
    </table>
  );
}

function Bowling({ card, players, bowlingNow }) {
  return (
    <table>
      <TableHead title="Bowling" columns={BOWLING} />
      <tbody>
        {card.bowlers.map((b) => (
          <Row key={b.id} name={players[b.id]} className={card.isOn && b.id === bowlingNow ? 'is-on' : undefined}>
            <td>{b.overs}</td>
            <td>{b.runs}</td>
            <td><b>{b.wickets}</b></td>
            <td>{b.wides}</td>
            <td>{b.noballs}</td>
            <td>{b.legalBalls > 0 && b.economy.toFixed(2)}</td>
          </Row>
        ))}
      </tbody>
    </table>
  );
}

function FallOfWickets({ card, players }) {
  return (
    <table>
      <thead><tr><th scope="col">Fall of wickets</th><th scope="col">Score</th><th scope="col">Over</th></tr></thead>
      <tbody>
        {card.fallOfWickets.map((fall) => (
          <Row key={fall.wicket} name={players[fall.player]}>
            <td>{fall.runs}/{fall.wicket}</td>
            <td>{fall.over}</td>
          </Row>
        ))}
      </tbody>
    </table>
  );
}

export function Scorecard({ match, view }) {
  const { players } = match;
  return (
    <section className="scorecard" aria-label="Scorecard">
      {view.scorecard.length === 0 && <p>The scorecard starts with the first ball.</p>}
      {inningsCards(match, view).map((card) => (
        <article key={card.innings} className="innings" style={{ '--team': card.team.color }}>
          <header>
            <h2>{card.team.name}</h2>
            <p>{card.innings === 1 ? 'Batting first' : `Chasing ${view.target}`}</p>
          </header>
          {card.summary && <InningsSummary {...card.summary} />}
          <Batting card={card} players={players} />
          {card.toBat.length > 0 && <p>{card.isOn ? 'Still to bat' : 'Did not bat'}: {card.toBat.map((id) => players[id]).join(', ')}</p>}
          <div className="bowling">
            <Bowling card={card} players={players} bowlingNow={view.bowler?.id} />
            {card.wickets > 0 && <FallOfWickets card={card} players={players} />}
          </div>
        </article>
      ))}
    </section>
  );
}

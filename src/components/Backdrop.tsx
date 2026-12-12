/**
 * The moving background from the Senda video: two soft glows, a dotted floor
 * and a few drifting shapes. Pure CSS (see "Moving backdrop" in globals.css),
 * so it costs nothing to load, and it stands still for people who ask for less motion.
 * It sits behind the page: put the content in a wrapper with "relative z-10".
 */
export function Backdrop() {
  return (
    <div className="backdrop" aria-hidden>
      <i className="glow-a" />
      <i className="glow-b" />
      <i className="floor" />
      {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => <i key={n} className={`shape s${n}`} />)}
    </div>
  );
}

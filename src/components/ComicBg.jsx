const WORDS = [
  { text: 'POW!',    cls: 'w1' },
  { text: 'BAM!',    cls: 'w2' },
  { text: 'ZAP!',    cls: 'w3' },
  { text: 'WHAM!',   cls: 'w4' },
  { text: 'BOOM!',   cls: 'w5' },
  { text: 'KA-POW!', cls: 'w6' },
  { text: 'CRASH!',  cls: 'w7' },
  { text: 'WOW!',    cls: 'w8' },
];

export default function ComicBg() {
  return (
    <div className="comic-bg" aria-hidden="true">
      {WORDS.map(({ text, cls }) => (
        <span key={cls} className={`comic-bg__word comic-bg__word--${cls}`}>
          {text}
        </span>
      ))}
    </div>
  );
}

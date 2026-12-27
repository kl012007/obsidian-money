import type { Account } from "../book";
import type { CardStatus } from "../cards";
import { percentText, t } from "../strings";
import { cls, Money } from "./kit";

/**
 * Patterns after old İznik tiles, one for each color, so that cards can be told apart without reading them:
 * stars, scales, and the three dots with waves that are called çintamani.
 */
const PATTERNS = [
  // Eight-pointed stars, linked at the corners.
  (
    <g>
      <path d="M28 8 34 14 42 14 42 22 48 28 42 34 42 42 34 42 28 48 22 42 14 42 14 34 8 28 14 22 14 14 22 14Z" />
      <path d="M28 18 31 21 35 21 35 25 38 28 35 31 35 35 31 35 28 38 25 35 21 35 21 31 18 28 21 25 21 21 25 21Z" />
      <path d="M28 0V8M28 48V56M0 28H8M48 28H56M0 0 14 14M56 0 42 14M0 56 14 42M56 56 42 42" />
    </g>
  ),
  // Scales.
  (
    <g>
      <path d="M0 28A28 28 0 0 1 56 28M8 28A20 20 0 0 1 48 28M16 28A12 12 0 0 1 40 28" />
      <path d="M-28 56A28 28 0 0 1 28 56M-20 56A20 20 0 0 1 20 56M-12 56A12 12 0 0 1 12 56M28 56A28 28 0 0 1 84 56M36 56A20 20 0 0 1 76 56M44 56A12 12 0 0 1 68 56" />
    </g>
  ),
  // Three dots over waves.
  (
    <g>
      <circle cx="28" cy="10" r="6" /><circle cx="19" cy="25" r="6" /><circle cx="37" cy="25" r="6" />
      <circle cx="29.5" cy="11.5" r="2.5" /><circle cx="20.5" cy="26.5" r="2.5" /><circle cx="38.5" cy="26.5" r="2.5" />
      <path d="M0 44C9 36 19 36 28 44S47 52 56 44M0 51C9 43 19 43 28 51S47 59 56 51" />
    </g>
  ),
];

function Tiles({ color, id }: { color: number; id: string }) {
  const name = `kese-tiles-${id.replace(/\W/g, "")}`;
  return (
    <svg class="kese-tiles" aria-hidden="true">
      <defs>
        <pattern id={name} width="56" height="56" patternUnits="userSpaceOnUse" patternTransform="translate(6 -10)">
          {PATTERNS[color % PATTERNS.length]}
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill={`url(#${name})`} />
    </svg>
  );
}

const Chip = () => (
  <svg class="kese-chip" viewBox="0 0 34 26" aria-hidden="true">
    <rect x=".75" y=".75" width="32.5" height="24.5" rx="5" />
    <path d="M1 9H12V17H1M33 9H22V17H33M12 9V1M22 9V1M12 17V25M22 17V25" />
  </svg>
);

/** A credit card, drawn as one. */
export function CardFace({ card, onClick, small }: { card: CardStatus; onClick?: () => void; small?: boolean }) {
  const { account } = card;
  const Tag = onClick ? "button" : "div";
  return (
    <Tag class={cls("kese-card", small && "is-small", card.used > 1 && "is-over")} data-card={account.color} onClick={onClick}>
      <Tiles color={account.color} id={account.id} />
      <span class="kese-card-top">
        <span class="kese-card-name">{account.name}</span>
        <span class="kese-card-last4">{account.last4 ? `•••• ${account.last4}` : account.currency}</span>
      </span>
      <Chip />
      <span class="kese-card-debt">
        <small>{card.debt < 0 ? t.cards.credit : t.cards.debt}</small>
        <Money value={Math.abs(card.debt)} currency={account.currency} />
      </span>
      {account.limit > 0 && (
        <span class="kese-card-limit">
          <span class="kese-card-bar">
            <i style={{ width: `${Math.min(100, card.used * 100)}%` }} />
          </span>
          <span class="kese-card-foot">
            <span>
              <Money value={card.available} currency={account.currency} round /> {t.cards.availableLower}
            </span>
            <span>{percentText(card.used)}</span>
          </span>
        </span>
      )}
    </Tag>
  );
}

/** A small sign for an account of any kind. */
export function Swatch({ account }: { account: Account }) {
  return <span class={cls("kese-swatch", `is-${account.kind}`)} data-card={account.color} aria-hidden="true" />;
}

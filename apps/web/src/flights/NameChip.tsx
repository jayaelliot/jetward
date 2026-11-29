import "./NameChip.css";

/**
 * A friend's first name in a neutral pill with a 16 px initial disc: first item of a
 * friend row's meta line, and above the pass on the friend's detail (`large`, 13 pt). Neutral on
 * purpose: no per-friend colours, blue stays "act / selected / progress".
 */
export function NameChip({
  name,
  initial,
  large = false,
}: {
  name: string;
  initial: string;
  large?: boolean;
}) {
  return (
    <span class={large ? "nc nc--lg" : "nc"}>
      <b class="nc__disc" aria-hidden="true">
        {initial}
      </b>
      {name}
    </span>
  );
}

import { STORES, type Store } from "../engine/types.ts";
import { STORE_LABEL } from "../format.ts";
import { LOGO } from "./logos.ts";

/** Every shape once per page. The logos only point here. */
export function LogoShapes() {
  return (
    <svg aria-hidden="true" width="0" height="0" className="absolute" focusable="false">
      {STORES.map((store) => (
        <symbol key={store} id={`logo-${store}`} viewBox="0 0 24 24">
          <path fillRule="evenodd" d={LOGO[store]} />
        </symbol>
      ))}
    </svg>
  );
}

/** `named` says the shop's name to screen readers and under the mouse. Leave it out where the name is written next to it. */
export function StoreLogo({ store, named = true, className = "size-4" }: { store: Store; named?: boolean; className?: string }) {
  return (
    <span title={named ? STORE_LABEL[store] : undefined} className="relative inline-flex shrink-0">
      <svg aria-hidden="true" focusable="false" fill="currentColor" className={className}>
        <use href={`#logo-${store}`} />
      </svg>
      {named ? <span className="sr-only">{STORE_LABEL[store]}, </span> : null}
    </span>
  );
}

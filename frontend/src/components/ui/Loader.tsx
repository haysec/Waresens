import { Spinner } from '../../ui';

/** Centered loading state for a page or a card. */
export function LoadingState({ label }: { label: string }) {
  return <div className="ui-loading"><Spinner label={label} /></div>;
}

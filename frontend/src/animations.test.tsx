import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import gsap from 'gsap';
import { useReveal } from './animations';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

function Page({ items, tick }: { items: string[]; tick: number }) {
  const ref = useReveal<HTMLDivElement>([items.length, tick]);
  return <div ref={ref}><header data-reveal>Hero</header>{items.map(item => <article key={item} data-reveal>{item}</article>)}</div>;
}

it('reveals each element once, even when the page re-renders as data arrives', () => {
  const fromTo = vi.spyOn(gsap, 'fromTo');
  const animated = () => fromTo.mock.calls.flatMap(([targets]) => (targets as Element[]).map(element => element.textContent));
  const view = render(<Page items={[]} tick={0} />);
  expect(animated()).toEqual(['Hero']);
  view.rerender(<Page items={['A', 'B']} tick={0} />);
  expect(animated()).toEqual(['Hero', 'A', 'B']);  // the hero is not faded out and in again
  view.rerender(<Page items={['A', 'B']} tick={1} />);
  expect(animated()).toEqual(['Hero', 'A', 'B']);  // nothing new: no animation at all
});

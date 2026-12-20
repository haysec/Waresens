import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { SafeText } from './SafeText';

afterEach(cleanup);

it('renders the supported authoring formats as semantic text', () => {
  const { container } = render(<SafeText text={'## Repérer\n\nDu **gras** et de *l’italique*.\n\n- Vérifier\n- Signaler\n\n1. Pause\n2. Action'} />);
  expect(screen.getByRole('heading', { name: 'Repérer' }).tagName).toBe('H3');
  expect(container.querySelector('strong')?.textContent).toBe('gras');
  expect(container.querySelector('em')?.textContent).toBe('l’italique');
  expect(screen.getAllByRole('list')).toHaveLength(2);
  expect(screen.getAllByRole('listitem')).toHaveLength(4);
});

it('treats arbitrary HTML and executable URLs as inert text', () => {
  const payload = '<img src=x onerror=alert(1)>\n<script>alert(1)</script>\n[ouvrir](javascript:alert(1))';
  const { container } = render(<SafeText text={payload} />);
  expect(container.querySelector('img')).toBeNull();
  expect(container.querySelector('script')).toBeNull();
  expect(container.querySelector('a')).toBeNull();
  expect(container.textContent).toContain('javascript:alert(1)');
  expect(container.textContent).toContain('<script>');
});

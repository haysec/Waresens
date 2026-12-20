import { describe, expect, it } from 'vitest';
import { ApiError } from './api';
import { errorMessage } from './ui';

describe('errorMessage', () => {
  it('uses neutral wording outside the module player', () => {
    expect(errorMessage(new ApiError(403, 'x'), 'fr')).toBe('Vous n’avez pas les droits nécessaires pour cette action.');
    expect(errorMessage(new ApiError(404, 'x'), 'fr')).toBe('Cet élément est introuvable ou a été supprimé.');
    expect(errorMessage(new ApiError(409, 'x'), 'en')).toBe('This action conflicts with existing data. Reload the page and try again.');
    expect(errorMessage(new ApiError(424, 'x'), 'fr')).toBe('Le service d’IA a renvoyé une erreur.');
  });

  it('keeps the module wording inside the module player', () => {
    expect(errorMessage(new ApiError(404, 'x'), 'fr', true)).toBe('Ce module n’est pas disponible.');
    expect(errorMessage(new ApiError(409, 'x'), 'fr', true)).toMatch(/^Ce module a changé/);
  });
});

// The breeds a pet hen can be: how she's drawn, and the color egg that breed really lays.

export type EggColor = 'brown' | 'tan' | 'white' | 'cream' | 'blue' | 'green' | 'gold';

export interface HenBreed {
  name: string;
  about: string;
  egg: EggColor;
  body: string;
  breast: string;
  wing: string;
  tail: string;
  neck?: string;     // only if it's a different color from the body
  legs: string;
  outline?: string;  // for pale birds, which would vanish on a white page
  barred?: boolean;
  bearded?: boolean;
  crested?: boolean; // a Silkie's pom-pom in place of a comb
}

export const BREEDS = {
  'rhode-island-red': {
    name: 'Rhode Island Red', egg: 'brown',
    about: 'Dependable, hungry, and in charge of the coop.',
    body: '#a3441b', breast: '#c0602c', wing: '#7c3213', tail: '#43200f', legs: '#e5a52c',
  },
  'barred-rock': {
    name: 'Barred Rock', egg: 'brown',
    about: 'Friendly, sturdy, and always dressed for a football game.',
    body: '#d3d7db', breast: '#d3d7db', wing: '#aeb4ba', tail: '#3f454c', legs: '#e5a52c', outline: '#6b7280', barred: true,
  },
  'buff-orpington': {
    name: 'Buff Orpington', egg: 'tan',
    about: 'Basically a golden retriever with feathers.',
    body: '#dda04a', breast: '#ecbd74', wing: '#c28333', tail: '#b0722a', legs: '#e8b9a4',
  },
  ameraucana: {
    name: 'Ameraucana', egg: 'blue',
    about: 'Fluffy cheeks, blue eggs, and she knows both are special.',
    body: '#6f8299', breast: '#8fa0b4', wing: '#55677d', tail: '#3b4859', legs: '#58616e', bearded: true,
  },
  'olive-egger': {
    name: 'Olive Egger', egg: 'green',
    about: 'A bit of everything. Lays eggs the color of a martini.',
    body: '#33302f', breast: '#4a4543', wing: '#211f1e', tail: '#191717', neck: '#a65a25', legs: '#5f6a5a', bearded: true,
  },
  leghorn: {
    name: 'Leghorn', egg: 'white',
    about: 'Fast, loud, and never once sat still for a photo.',
    body: '#fbfaf5', breast: '#ffffff', wing: '#e9e6dc', tail: '#f1eee5', legs: '#e5a52c', outline: '#a8a294',
  },
  silkie: {
    name: 'Silkie', egg: 'cream',
    about: 'Mostly fluff. Cannot see where she is going.',
    body: '#f0e2c6', breast: '#f8efdc', wing: '#dfcba4', tail: '#e6d5b2', legs: '#4b5563', outline: '#b59e74', crested: true,
  },
} satisfies Record<string, HenBreed>;

export type BreedId = keyof typeof BREEDS;
export const BREED_IDS = Object.keys(BREEDS) as BreedId[];
export const DEFAULT_BREED: BreedId = 'rhode-island-red';

export const isBreed = (id: unknown): id is BreedId => BREED_IDS.includes(id as BreedId);
// A breed from a newer version of the site is drawn as the default until the page is reloaded.
export const breedOf = (id: string): HenBreed => BREEDS[isBreed(id) ? id : DEFAULT_BREED];
export const randomBreed = (roll = Math.random()): BreedId => BREED_IDS[Math.floor(roll * BREED_IDS.length)]!;
export const nextBreed = (id: BreedId): BreedId => BREED_IDS[(BREED_IDS.indexOf(id) + 1) % BREED_IDS.length]!;
export const withArticle = (name: string) => `${/^[AEIOU]/.test(name) ? 'An' : 'A'} ${name}`;

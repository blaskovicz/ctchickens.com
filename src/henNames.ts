// What a hen is called if whoever keeps her doesn't name her. Some will end up on the leaderboard, so
// keep them friendly, and no longer than MAX_NAME_LENGTH in shared-hen.ts.
export const HEN_NAMES = [
  'Henrietta', 'Eggatha', 'Hennifer', 'Attila', 'Clucky', 'Pearl', 'Dottie', 'Mabel', 'Ginger', 'Pepper',
  'Biscuit', 'Waffles', 'Marigold', 'Clementine', 'Goldie', 'Penny', 'Hazel', 'Olive', 'Maple', 'Butterscotch',
  'Dumpling', 'Noodle', 'Pickles', 'Peaches', 'Beatrix', 'Gertrude', 'Mildred', 'Ethel', 'Opal', 'Tilly',
];
export const randomHenName = (roll = Math.random()): string => HEN_NAMES[Math.floor(roll * HEN_NAMES.length)]!;

// Decks que l'IA sait prendre. La première ligne de chaque liste est le Leader.

export interface AiDeck {
  id: string;
  list: string;
}

const lines = (text: string) => text.trim().split(/\s*,\s*/).join('\n');

export const AI_DECKS: readonly AiDeck[] = [
  {
    id: 'OP18-021',
    list: lines(
      '1xOP18-021, 4xEB02-017, 3xOP15-035, 4xOP18-070, 4xOP18-061, 4xOP18-031, 4xEB02-035, 3xOP18-072, 1xEB02-061, 4xOP18-034, 3xOP18-118, 4xOP18-074, 2xOP18-075, 4xOP18-076, 2xOP18-077, 4xOP18-078',
    ),
  },
  {
    id: 'OP17-039',
    list: lines(
      '1xOP17-039, 3xOP08-051, 2xOP17-050, 4xOP17-045, 4xOP17-052, 4xOP17-054, 1xEB05-028, 2xOP17-042, 2xOP17-044, 4xOP17-046, 4xOP17-049, 4xOP17-040, 4xOP17-048, 4xOP17-118, 4xOP17-055, 4xOP17-056',
    ),
  },
  {
    id: 'OP18-060',
    list: lines(
      '1xOP18-060, 4xOP18-084, 4xOP18-085, 4xOP18-064, 4xOP18-083, 4xOP18-088, 4xOP18-119, 5xOP18-093, 2xOP18-065, 2xOP15-077, 4xOP15-078, 4xOP18-095, 4xOP18-096, 1xOP07-076, 4xOP18-097',
    ),
  },
  {
    id: 'ST10-002',
    list: lines(
      '1xST10-002, 4xEB04-002, 4xOP01-016, 4xEB05-033, 2xST21-003, 4xOP17-074, 3xST18-001, 3xOP05-067, 4xEB01-061, 4xEB04-007, 3xP-107, 4xOP05-119, 4xOP15-078, 3xOP09-078, 4xST31-005',
    ),
  },
];

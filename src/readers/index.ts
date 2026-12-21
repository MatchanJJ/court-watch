import { dinkhubs } from './dinkhubs';
import { dinkpoint } from './dinkpoint';
import { dulaco } from './dulaco';
import { homecourt } from './homecourt';
import { paddletop } from './paddletop';
import { picklebuddy } from './picklebuddy';
import { pickleconnect } from './pickleconnect';
import { picklecourt } from './picklecourt';
import { rezerv } from './rezerv';
import type { Reader } from './types';

/** Every reader Court Watch knows. Adding a platform: one reader file and one line here. */
export const readers: Reader[] = [
  homecourt,
  rezerv,
  dinkhubs,
  picklebuddy,
  dulaco,
  paddletop,
  picklecourt,
  dinkpoint,
  pickleconnect,
];

export const readerFor = (url: URL) => readers.find((r) => r.matches(url));
export const readerById = (id: string) => readers.find((r) => r.id === id);

/** Garage choices are shared by the model, vehicle and audio. */
export const KART_ROSTER = [
  { id: 'pine', name: 'Pine Runner', trait: 'Balanced' },
  { id: 'ember', name: 'Ember', trait: 'Top speed' },
  { id: 'glacier', name: 'Glacier', trait: 'Quick steering' },
] as const;

export type KartId = (typeof KART_ROSTER)[number]['id'];
export const DEFAULT_KART_ID: KartId = 'pine';

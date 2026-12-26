/** Every line the game says aloud. The keys name the recordings in ./voice (made by scripts/build_mission_voice.py). `scene<n>` opens scene n. */
export const LINES = {
  help: 'Help! An alien is drinking our water! Shut the valves around it!',
  scene1: 'Shut the valves!',
  scene2: 'It’s back! At Borough Hall!',
  scene3: 'Now it’s on Washington Avenue!',
  scene4: 'Boot Road! Watch out for rusty valves!',
  scene5: 'Two of them! Keep the water on at the school!',
  scene6: 'Downing Avenue! This one is sneaky!',
  scene7: 'Two more on Beech Street! Hurry!',
  scene8: 'Green Street! This is the big one!',
  stuck: 'It’s stuck! Shut the next ones!',
  moved: 'It moved! Get it!',
  school: 'The school needs water! Open one!',
  got1: 'Got it!',
  got2: 'Nice one!',
  got3: 'Trapped!',
  lost: 'Oh no! Try again!',
  won: 'You saved Downingtown!',
} as const
export type Line = keyof typeof LINES

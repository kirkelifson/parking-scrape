import globals from 'globals';

export default [
  { ignores: ['visualization/vendor/**'] },
  {
    files: ['visualization/*.{js,cjs}'],
    rules: {
      'no-constant-condition': ['error', { checkLoops: false }],
      'no-dupe-args': 'error',
      'no-dupe-keys': 'error',
      'no-unreachable': 'error',
      'no-undef': 'error',
    },
  },
  {
    // These files are classic scripts loaded in order, not ES modules.
    files: ['visualization/*.js'],
    languageOptions: {
      sourceType: 'script',
      globals: {
        ...globals.browser,
        module: 'readonly',
        require: 'readonly',
        ParkingArena: 'readonly',
        ParkingCampusMascots: 'readonly',
        ParkingCampusPaths: 'readonly',
        ParkingCampusWalk: 'readonly',
        ParkingCampusWalkways: 'readonly',
        ParkingDecks: 'readonly',
        ParkingEola: 'readonly',
        ParkingEolaScene: 'readonly',
        ParkingGreek: 'readonly',
        ParkingGreekWalk: 'readonly',
        ParkingHighway: 'readonly',
        ParkingHighwayScene: 'readonly',
        ParkingLandscape: 'readonly',
        ParkingLakeClaire: 'readonly',
        ParkingMapLayout: 'readonly',
        ParkingPedestrianMap: 'readonly',
        ParkingReplay: 'readonly',
        ParkingSchoolCalendar: 'readonly',
        ParkingStadium: 'readonly',
        ParkingBaseball: 'readonly',
        ParkingBaseballPark: 'readonly',
        ParkingSurfaceLots: 'readonly',
        ParkingTraffic: 'readonly',
        ParkingWesh: 'readonly',
        UCFCampusDetail: 'readonly',
        UCFDowntownDetail: 'readonly',
        UCFDowntownStreets: 'readonly',
      },
    },
  },
  {
    files: ['visualization/*.cjs'],
    // Tests load browser modules with a stub assigned to global.window.
    languageOptions: { globals: { ...globals.node, window: 'readonly' } },
  },
];

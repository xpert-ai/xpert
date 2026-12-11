/* eslint-disable */
export default {
  displayName: 'formly',
  preset: '../../jest.preset.js',
  setupFilesAfterEnv: ['<rootDir>/src/test-setup.ts'],
  coverageDirectory: '../../coverage/libs/formly',
  transform: {
    '^.+\\.(ts|mjs|js|html|svg)$': [
      'jest-preset-angular',
      {
        tsconfig: '<rootDir>/tsconfig.spec.json',
        stringifyContentPathRegex: '\\.(html|svg)$'
      }
    ]
  },
  transformIgnorePatterns: ['node_modules/(?!lodash-es|nanoid|marked|@angular/common/locales|.*\\.mjs$)'],
  testPathIgnorePatterns: ['<rootDir>/src/test.ts'],
  moduleNameMapper: {
    // Hugeicons publishes ESM; its declared CommonJS entry is absent.
    '^@hugeicons/angular$': '<rootDir>/../../node_modules/@hugeicons/angular/dist/fesm2022/hugeicons-angular.mjs'
  },
  snapshotSerializers: [
    'jest-preset-angular/build/serializers/no-ng-attributes',
    'jest-preset-angular/build/serializers/ng-snapshot',
    'jest-preset-angular/build/serializers/html-comment'
  ]
}

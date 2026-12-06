/** @jest-config-loader ts-node */
import serverConfig from '../../server/jest.config'
export default {
  ...serverConfig,
  displayName: 'skill-engineering',
  preset: '../../../jest.preset.js',
  moduleNameMapper: {
    '^@xpert-ai/contracts$': '<rootDir>/../../contracts/dist/index.cjs.js',
    '^@xpert-ai/plugin-sdk$': '<rootDir>/../../plugin-sdk/dist/index.cjs.js'
  },
  coverageDirectory: '../../../coverage/packages/plugins/skill-engineering'
}

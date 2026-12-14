const { defineConfig } = require('vitest/config')

let reporterOptions = {}
if (process.env.CI) {
  reporterOptions = {
    reporters: [
      'default',
      [
        'junit',
        {
          classnameTemplate: `Unit tests.{filename}`,
        },
      ],
    ],
    outputFile: 'reports/junit-vitest-unit.xml',
  }
}
module.exports = defineConfig({
  test: {
    env: { REQ_VALIDATION_MODE: 'enforce' },
    include: ['test/unit/js/**/*.test.{js,ts}'],
    setupFiles: ['./test/unit/setup.js'],
    isolate: false,
    testNamePattern: process.env.TEST_NAME_PATTERN || undefined,
    ...reporterOptions,
  },
})

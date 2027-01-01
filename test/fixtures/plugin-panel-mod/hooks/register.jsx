// The panel of the real-CLI contract test (tools/release/dialog-contract-panel.js): a row of text, a row with an emoji, and a button whose
// label counts its presses, so that a press can be seen on the screen.
export const register = (on) => {
  let presses = 0

  on('ui.render', { component: 'AbovePrompt' }, ($, e) => {
    const { Box, Button, Text } = $.ui.resolve(e)
    const press = () => {
      presses += 1
      $.ui.invalidate('ui.render')
    }

    return (
      <Box flexDirection="column">
        <Text>famspike panel first row</Text>
        <Text>famspike panel rocket 🚀 row</Text>
        <Button key="press" label={`pressed ${presses} times`} onPress={press} />
      </Box>
    )
  })
}

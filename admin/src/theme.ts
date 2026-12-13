import { createTheme, type MantineColorsTuple } from '@mantine/core';

// Avocado green scale; shade 7 = #3F6B22 (brand primary, AA on white).
const avocado: MantineColorsTuple = ['#f1f7ea', '#e1edd4', '#c3dba8', '#a2c878', '#86b752', '#6f9e3b', '#56832d', '#3f6b22', '#33571b', '#253f12'];
const mango: MantineColorsTuple = ['#fff6e0', '#ffebc2', '#ffd585', '#ffbd44', '#ffa915', '#ff9d00', '#e68b00', '#b36c00', '#8a5a00', '#5c3c00'];
const sage: MantineColorsTuple = ['#eef7f3', '#dcede5', '#b6dacb', '#9accb8', '#73b59b', '#58a386', '#46907a', '#2f6b5a', '#255647', '#173a30'];

export const theme = createTheme({
  primaryColor: 'avocado',
  primaryShade: { light: 7, dark: 4 },
  colors: { avocado, mango, sage },
  fontFamily: 'Manrope, "Segoe UI", system-ui, -apple-system, sans-serif',
  headings: { fontFamily: 'Poppins, "Segoe UI", system-ui, sans-serif', fontWeight: '600' },
  defaultRadius: 'md',
  cursorType: 'pointer',
  components: {
    Button: { defaultProps: { radius: 'md' } },
    Paper: { defaultProps: { radius: 'lg' } },
    Card: { defaultProps: { radius: 'lg', withBorder: true } },
  },
});

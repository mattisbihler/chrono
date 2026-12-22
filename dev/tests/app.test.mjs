// The app in a real browser (one Chrome for all tests). Everything: node --test dev/tests/*.test.mjs
// Only some of them: node --test --test-name-pattern="Game" dev/tests/app.test.mjs
// Unit tests stay in their own file: they replace the global fetch, which browser.mjs needs.
import { runTests } from './browser.mjs';
import './play.mjs';
import './create.mjs';
import './game.mjs';
import './backup.mjs';
import './landing.mjs';
import './screens.mjs';

runTests();

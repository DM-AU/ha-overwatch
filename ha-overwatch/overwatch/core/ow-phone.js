/* HA Overwatch: is this a phone, and the menu that the sidebar is on a phone (D-137).
 * styles/20-phone.css says how the menu, Search, Log, Settings and the floor pages look there.
 * Classic script: functions are global. */

// The same as in the style sheets. By width too, or a tablet would become a phone while its keyboard is open.
const PHONE = window.matchMedia('(max-width: 700px), (max-width: 950px) and (max-height: 500px)');
const isPhone = () => PHONE.matches;

// On a phone the sidebar covers the page, so it is open only while someone is choosing, and that is never saved.
let _phoneMenuOpen = false;
const phoneMenuOpen = () => _phoneMenuOpen;
function setPhoneMenu(open) { _phoneMenuOpen = open; phoneShade(); }

// The dark layer behind the menu and the list of floors. A tap on it closes them and goes no further.
function phoneShade() {
  let shade = document.getElementById('phoneShade');
  const on = isPhone() && (_phoneMenuOpen || !!document.getElementById('floorFlyout'));
  if (!shade && on) {
    shade = document.createElement('div');
    shade.id = 'phoneShade';
    shade.onclick = () => {
      document.getElementById('floorFlyout')?.remove();
      document.getElementById('floorsBtn')?.classList.remove('active');
      if (_phoneMenuOpen) document.getElementById('collapseBtn')?.click();
      phoneShade();
    };
    document.body.appendChild(shade);
  }
  shade?.classList.toggle('on', on);
}

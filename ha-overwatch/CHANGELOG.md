# Changelog

## 0.10.20
*2027-01-02*

### Added
- The status list shows how many zones are on beside each group and "All zones", such as "3/5 zones", next to the count of cameras.
### Changed
- A zone that detects something now flashes in one of three colours, the same for a person, an animal, a vehicle, a door and everything else. Red: an alarm that is Armed has the zone. Blue: the zone is on and its alarms are Disarmed. Grey: the zone is off. The status list, the zone pop-up and the floor picker use the same colours.
- Smoke and gas are always red, also when the zone is off.
- The dot in the status bar is blue when the zones are on and grey when they are off. It was red and green, which say Armed and Disarmed.
### Removed
- "Detection colours" in Settings, and the tick for smoke and gas beside it. Colours chosen before are reset on every device. A screen that is always on needs its page reloaded once after the update.

## 0.10.19
*2027-01-02*

### Added
- "Arm it again", in the alarm editor under "Automatic arming", has a new choice: "When nobody is there any more". Movement in the alarm's own zones then starts the minutes again. Animals do not count. "After a set time" works as before, and is what your alarms keep.
### Changed
- "Automatic arming" is simpler. One sentence at the top says what the alarm does and changes as you choose. Below it you tick what disarms the alarm, "Someone goes out" and "Someone is let in", and you choose once when it arms again. Doors and movement sensors are chosen once, behind "Change".
- "Arms and disarms by itself" is now "Who's home, day and night", closed until you need it. Coming home is a tick there.
- Nothing changes in how your alarms work. An alarm that had other doors, sensors or minutes in two places keeps both and works as before. The editor shows both until you choose one.
- Unticking a reason keeps what you chose there, so you can tick it again later.
- With "Who's home" On, the rules decide what the alarm goes to when its time is up, so it does not arm for a moment by day when they say Disarmed.
### Removed
- The button "Use the usual levels" in the alarm editor.

## 0.10.18
*2027-01-02*

### Fixed
- "set by" beside an alarm's time now names whatever last changed it. When a second door opened, or someone added time, the time was right but it still named the first door or person.
- A door is called by its own name there and in the notice about an open door, such as "Front Gate" or "Front Door", and not by the name of its sensor. A name you gave it in the Zone Editor still comes first.
- The notice about an open door now also counts time that someone added: "Arms 45 min after it closes".

## 0.10.17
*2027-01-02*

### Changed
- It is now obvious when an alarm stays Disarmed because a door is open. The Home Assistant card has a large orange notice with the door, such as "Front Gate is open", and "Arms 15 min after it closes". Once it closes, the time counts down in large figures in the same place. Restart Home Assistant once to get the new card.
- The dashboard and the zone pop-up show the same under the alarm, also without opening its timer.

## 0.10.16
*2027-01-02*

### Added
- "Disarm when someone is let in", in the alarm editor under "Automatic arming". Choose gates or doors with access control, such as UniFi Access, and the alarm is disarmed when someone is let in there, also when it is Pending or Triggered (its report is still sent). Choose whether anyone counts or only some people, and whether opening it from Home Assistant counts too. An opening by one of your automations counts as authorised too. Someone who is refused, someone going out, and a press that closes an open gate do not disarm it. It is off until you choose a gate.
- The same list has other doors that Home Assistant can open, such as a garage door: those with a control in the Zone Editor. Opening one from Home Assistant disarms the alarm. Opening it with a wall button, a remote or a key does not, because Home Assistant can't tell who that was.
- When a door has kept an alarm Disarmed for an hour, the people who get that alarm's alerts get one message that says which door is still open.
### Changed
- An alarm that was disarmed because someone went out now stays Disarmed while that door is open, and the minutes start again when it closes. Before, it armed when the minutes were over, also with the door open. The same goes for "Arms and disarms by itself": an area stays in use while a door that someone went through is open, unless everyone is out.
- The dashboards say what an alarm waits for, such as "Disarmed until Front Gate closes, then arms in 15 min". So does the alarm card in Home Assistant, after you restart Home Assistant once.
- A door that stops reporting while it is open is waited for during an hour. After that the minutes run and the alarm arms, so that one broken sensor does not leave it Disarmed for good. Arming by hand works as before, also with a door open.

## 0.10.15
*2027-01-02*

### Changed
- "Doors people go out by" and the movement sensors below it are now chosen like the zones under "Where": by floor, group or zone. Tick a zone to use all its doors, also those you add to it later, or open it to tick single doors. "Arms and disarms by itself" has the same lists. What you ticked before stays as it was, one by one.
- The movement list no longer has animal detections, nor sensors in zones marked as outside, because neither shows that someone is going out. What you ticked before keeps working, and any sensor is still under "Choose another sensor from Home Assistant".
### Fixed
- "People and PINs" and "How long reports are kept" in the alarm editor seemed to do nothing: they opened behind the editor. They now open on top of it, and your unsaved changes are still there when you close them. "How long reports are kept" goes straight to that setting.

## 0.10.14
*2027-01-02*

### Fixed
- "Doors people go out by" in the alarm editor still listed sensors that are not doors, such as the sounds that a camera called "Gate" hears. It now lists exactly the doors in the Zone Editor and nothing else. A door that is ignored there, or still waits to be added, is not listed.
- The movement list leaves out doorbells, and what only has a word like "car" somewhere in its name.
- A door or sensor that you chose before stays chosen, and says so when it is ignored in the Zone Editor.

## 0.10.13
*2027-01-02*

### Fixed
- A phone alert could name one camera and show the picture of another. When the camera that detected something did not answer with a picture, the alert used the next camera in the zone without saying so. Now Overwatch first takes the picture from that camera's live video or its small stream, as the reports already did, so the alert shows the camera it names and waits less for a slow one.
- Only when that camera gives nothing at all does an alert show another camera in the zone, and then it says which one and why.
### Changed
- A report and an alert that want a picture from the same camera at the same moment ask for it once, which is less work for the camera.

## 0.10.12
*2027-01-02*

### Changed
- In the alarm editor, "Pause when someone goes out" is now "Disarm when someone goes out", because that is what happens: the alarm is disarmed for the minutes you choose, then arms again by itself. The Daily Report uses the same words. How it works has not changed.
- Its minutes have a minus and a plus, like the other times in the editor. So do the minutes without movement under "Arms and disarms by itself".
- "Doors people go out by" lists only the doors from the Zone Editor, with their zone, and the movement list only the movement sensors in your zones. Any other sensor is under "Choose another sensor from Home Assistant" below each list. What you chose before stays chosen and is at the top, also when it is not a door or movement sensor in the Zone Editor. The same lists are under "Arms and disarms by itself".

## 0.10.11
*2027-01-02*

### Added
- Reports can leave out what was detected nearby. Each alarm has two ticks for it under Alerts: "Also show what other zones detected" for when it is triggered, and "Also show what zones next to it detected" for what is set to Report. Both are on, so your reports stay as they are until you untick them.
### Changed
- In the alarm editor, "After the event" under Alerts is now "After the triggered event", because it is only about a triggered alarm. "At once" is now "When it is triggered".

## 0.10.10
*2027-01-02*

### Changed
- On a phone the sidebar is a menu from the bottom of the screen, with the name of each page below its icon. Choosing a page closes it, and so does a tap beside it. It no longer stays open over the floor plan the next time you open Overwatch. Larger screens keep the sidebar as it was.
- On a phone Search, Log, Settings and a floor's settings cover the whole screen, with bigger buttons and text. Before, part of Search and Settings was off the left edge. An iPhone no longer zooms in when you tap one of their fields.
- On a phone the list of floors opens from the bottom, with rows that are easy to tap.

## 0.10.9
*2027-01-02*

### Fixed
- An open dashboard turned a zone's switch on again by itself each time the zone detected something or became clear. So a zone that was turned off at that very moment could come back on, and a dashboard that keeps its own zone states could change that zone for the whole home. Dashboards no longer do this. Buttons, and the switches for a group, a floor or all zones, work as before. On a device that may not arm, it also filled the add-on's log with "call-service refused".

## 0.10.8
*2027-01-02*

### Added
- A tick in each alarm, under Alerts, "For what is set to Report": "Also email what there is so far when something is still being detected after 15 minutes". It is on, as before. Untick it to get one email only, when it is over.
### Fixed
- Two emails about one event. After 15 minutes a report said "still going on" although nothing had been detected for a while, and the full one followed minutes later. The first is now only sent while something is really being detected, so you get fewer of them. This is so for the reports of every alarm. Reports of a triggered alarm are not changed.

## 0.10.7
*2027-01-02*

### Added
- "Put in one report" in each alarm, under Alerts, "For what is set to Report": "What happens in one place", as now, or "Everything this alarm sees, in any zone". The second gives one email for everything the alarm saw until it has seen nothing for the minutes you set, for example all animals around the house. Nothing changes until you choose it, and the reports of other alarms stay as they are. Phones are still alerted for each new place. If it goes on for an hour, the next report begins.
- A report with several detections says why they are in one report, under "In one report".
### Changed
- The alarm editor explains better when detections become one report: the same zone within the alarm's minutes, and zones near each other within 1 minute, which you can change on the Reports page.

## 0.10.6
*2027-01-02*

### Fixed
- Reports by email could show a picture from an older report, with the time and camera name of the new one. The pictures in every email had the same names ("picture1", "picture2"), so a phone's mail app could show one it had kept from an earlier email. Each email now names its pictures for itself. The pictures in the PDF and the History were always the right ones. Emails you already have cannot be changed.
### Changed
- "Also show the other cameras in the area" (in an alarm, under Alerts) now also counts for the emails about what is set to Report. Before, those always had pictures from cameras nearby, whatever you chose. An alarm where it is not ticked no longer gets them: tick it to have them back.

## 0.10.5
*2027-01-01*

### Added
- "Only for these zones" on an alarm's light action. The action starts and ends by what is detected in the zones you tick. So one alarm can have an action for each zone or a few zones, with its own off time, "Only run" and lights. With "All of the zones chosen above", a detection in any of them turns on the lights of all of them. With none ticked it is for all of the alarm's zones, as now.
- "Leave these lights out" on an alarm's light action that uses the lights of zones. The editor warns when a group you kept turns on a light that you leave out.
- With a second light action in an alarm, a button ticks the zones that no other light action is for.

## 0.10.4
*2027-01-01*

### Changed
- The zone pop-up has "All on" and "All off" beside Lights, in a zone with two or more lights. Before, one button did both, and it became "All off" only when every light was on, so you could not turn off a zone with only some lights on.
### Fixed
- A light in Fault no longer stops you from turning off the zone's other lights together, in the zone pop-up or with a light icon on the floor plan that is set to switch all lights in its zone.

## 0.10.3
*2027-01-01*

### Added
- Lights of an alarm can go off zone by zone while the alarm is still triggered: "Each zone by itself, also while the alarm is triggered", under "Turn OFF" of a light action that is set to "Only the zone where something is detected". Each zone's lights go off when nothing is detected in that zone any more, after the time you set. Not ticked unless you choose it: until then the lights of a triggered alarm stay on until it is no longer triggered, as now.
### Changed
- Light and siren actions say outright when they end, for everything you chose: for example "Each zone's lights go off 2 minutes after nothing is detected in that zone any more", and what disarming does to them. The text changes as you change the action.
- What an alarm does in Home Assistant starts at once instead of up to 5 seconds late: its lights, sirens and other actions, its alarm panel, and your automations that start from the alarm's triggered sensors. A detection shorter than 5 seconds is no longer missed there. This needs one restart of Home Assistant after the update; until then it works as before.

## 0.10.2
*2027-01-01*

### Fixed
- The search box of the Automation Editor lost the cursor after every letter. You can now type on, and a phone's keyboard stays open, also while the list is refreshing.
- The search box in "Devices to sort out" is kept while you type too. Before, it was replaced at every letter.
- A box you are typing in, in an open automation, no longer loses the cursor when Home Assistant's list of devices changes.

## 0.10.1
*2027-01-01*

### Added
- Each alarm can say what Disarm does to its zones: turn them off, as now, or leave them on. It is in the alarm editor under "Arming and disarming by hand", "What disarming does to its zones". It counts for the alarm's switch in the status overlay and the Alarm Manager, its Disarm button in the zone pop-up, and Disarm on a phone alert. Nothing changes until you choose it. The buttons "Disarmed, zones on" and "Disarmed, zones off" do what they say, and Home Assistant's own alarm panel and your automations still turn the zones off.
### Changed
- The choice for "Disarm for" is in the same place, and says where it counts and that a Home Assistant card can have its own.
- Version numbers go up more slowly: the middle number is now only for a substantial new feature.
### Fixed
- After closing the PIN keypad without a PIN, a dashboard could show an alarm as Disarmed, or a zone as off, for a moment while nothing had changed.

---
[All changes](https://github.com/DM-AU/ha-overwatch/blob/main/CHANGELOG.md)

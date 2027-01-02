# Changelog

All notable changes to HA Overwatch. Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Versions match `ha-overwatch/config.yaml`.

## [Unreleased]

## [0.10.22] - 2027-01-02
### Fixed
- A door sensor that flickers, closed and open again within two seconds, no longer counts as someone opening the door. Before, closing a door could disarm an alarm that you had just armed.
- A door that was open when you armed the alarm is watched once it has stayed closed for two seconds, so a flicker while you close it does not trigger the alarm. Opening a closed door counts at once, as before.

## [0.10.21] - 2027-01-02
### Fixed
- The time to arm again could count down while a door was still open. This happened when the alarm was armed with that door open, such as with Stop on the alarm card, and another door then disarmed it: it waited only for the door opened last. It now waits for every door and gate chosen under "Automatic arming" that is open, and names them all.

## [0.10.20] - 2027-01-02
### Added
- The status list shows how many zones are on beside each group and "All zones", such as "3/5 zones", next to the count of cameras.
### Changed
- A zone that detects something now flashes in one of three colours, the same for a person, an animal, a vehicle, a door and everything else. Red: an alarm that is Armed has the zone. Blue: the zone is on and its alarms are Disarmed. Grey: the zone is off. The status list, the zone pop-up and the floor picker use the same colours.
- Smoke and gas are always red, also when the zone is off.
- The dot in the status bar is blue when the zones are on and grey when they are off. It was red and green, which say Armed and Disarmed.
### Removed
- "Detection colours" in Settings, and the tick for smoke and gas beside it. Colours chosen before are reset on every device. A screen that is always on needs its page reloaded once after the update.

## [0.10.19] - 2027-01-02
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

## [0.10.18] - 2027-01-02
### Fixed
- "set by" beside an alarm's time now names whatever last changed it. When a second door opened, or someone added time, the time was right but it still named the first door or person.
- A door is called by its own name there and in the notice about an open door, such as "Front Gate" or "Front Door", and not by the name of its sensor. A name you gave it in the Zone Editor still comes first.
- The notice about an open door now also counts time that someone added: "Arms 45 min after it closes".

## [0.10.17] - 2027-01-02
### Changed
- It is now obvious when an alarm stays Disarmed because a door is open. The Home Assistant card has a large orange notice with the door, such as "Front Gate is open", and "Arms 15 min after it closes". Once it closes, the time counts down in large figures in the same place. Restart Home Assistant once to get the new card.
- The dashboard and the zone pop-up show the same under the alarm, also without opening its timer.

## [0.10.16] - 2027-01-02
### Added
- "Disarm when someone is let in", in the alarm editor under "Automatic arming". Choose gates or doors with access control, such as UniFi Access, and the alarm is disarmed when someone is let in there, also when it is Pending or Triggered (its report is still sent). Choose whether anyone counts or only some people, and whether opening it from Home Assistant counts too. An opening by one of your automations counts as authorised too. Someone who is refused, someone going out, and a press that closes an open gate do not disarm it. It is off until you choose a gate.
- The same list has other doors that Home Assistant can open, such as a garage door: those with a control in the Zone Editor. Opening one from Home Assistant disarms the alarm. Opening it with a wall button, a remote or a key does not, because Home Assistant can't tell who that was.
- When a door has kept an alarm Disarmed for an hour, the people who get that alarm's alerts get one message that says which door is still open.
### Changed
- An alarm that was disarmed because someone went out now stays Disarmed while that door is open, and the minutes start again when it closes. Before, it armed when the minutes were over, also with the door open. The same goes for "Arms and disarms by itself": an area stays in use while a door that someone went through is open, unless everyone is out.
- The dashboards say what an alarm waits for, such as "Disarmed until Front Gate closes, then arms in 15 min". So does the alarm card in Home Assistant, after you restart Home Assistant once.
- A door that stops reporting while it is open is waited for during an hour. After that the minutes run and the alarm arms, so that one broken sensor does not leave it Disarmed for good. Arming by hand works as before, also with a door open.

## [0.10.15] - 2027-01-02
### Changed
- "Doors people go out by" and the movement sensors below it are now chosen like the zones under "Where": by floor, group or zone. Tick a zone to use all its doors, also those you add to it later, or open it to tick single doors. "Arms and disarms by itself" has the same lists. What you ticked before stays as it was, one by one.
- The movement list no longer has animal detections, nor sensors in zones marked as outside, because neither shows that someone is going out. What you ticked before keeps working, and any sensor is still under "Choose another sensor from Home Assistant".
### Fixed
- "People and PINs" and "How long reports are kept" in the alarm editor seemed to do nothing: they opened behind the editor. They now open on top of it, and your unsaved changes are still there when you close them. "How long reports are kept" goes straight to that setting.

## [0.10.14] - 2027-01-02
### Fixed
- "Doors people go out by" in the alarm editor still listed sensors that are not doors, such as the sounds that a camera called "Gate" hears. It now lists exactly the doors in the Zone Editor and nothing else. A door that is ignored there, or still waits to be added, is not listed.
- The movement list leaves out doorbells, and what only has a word like "car" somewhere in its name.
- A door or sensor that you chose before stays chosen, and says so when it is ignored in the Zone Editor.

## [0.10.13] - 2027-01-02
### Fixed
- A phone alert could name one camera and show the picture of another. When the camera that detected something did not answer with a picture, the alert used the next camera in the zone without saying so. Now Overwatch first takes the picture from that camera's live video or its small stream, as the reports already did, so the alert shows the camera it names and waits less for a slow one.
- Only when that camera gives nothing at all does an alert show another camera in the zone, and then it says which one and why.
### Changed
- A report and an alert that want a picture from the same camera at the same moment ask for it once, which is less work for the camera.

## [0.10.12] - 2027-01-02
### Changed
- In the alarm editor, "Pause when someone goes out" is now "Disarm when someone goes out", because that is what happens: the alarm is disarmed for the minutes you choose, then arms again by itself. The Daily Report uses the same words. How it works has not changed.
- Its minutes have a minus and a plus, like the other times in the editor. So do the minutes without movement under "Arms and disarms by itself".
- "Doors people go out by" lists only the doors from the Zone Editor, with their zone, and the movement list only the movement sensors in your zones. Any other sensor is under "Choose another sensor from Home Assistant" below each list. What you chose before stays chosen and is at the top, also when it is not a door or movement sensor in the Zone Editor. The same lists are under "Arms and disarms by itself".

## [0.10.11] - 2027-01-02
### Added
- Reports can leave out what was detected nearby. Each alarm has two ticks for it under Alerts: "Also show what other zones detected" for when it is triggered, and "Also show what zones next to it detected" for what is set to Report. Both are on, so your reports stay as they are until you untick them.
### Changed
- In the alarm editor, "After the event" under Alerts is now "After the triggered event", because it is only about a triggered alarm. "At once" is now "When it is triggered".

## [0.10.10] - 2027-01-02
### Changed
- On a phone the sidebar is a menu from the bottom of the screen, with the name of each page below its icon. Choosing a page closes it, and so does a tap beside it. It no longer stays open over the floor plan the next time you open Overwatch. Larger screens keep the sidebar as it was.
- On a phone Search, Log, Settings and a floor's settings cover the whole screen, with bigger buttons and text. Before, part of Search and Settings was off the left edge. An iPhone no longer zooms in when you tap one of their fields.
- On a phone the list of floors opens from the bottom, with rows that are easy to tap.

## [0.10.9] - 2027-01-02
### Fixed
- An open dashboard turned a zone's switch on again by itself each time the zone detected something or became clear. So a zone that was turned off at that very moment could come back on, and a dashboard that keeps its own zone states could change that zone for the whole home. Dashboards no longer do this. Buttons, and the switches for a group, a floor or all zones, work as before. On a device that may not arm, it also filled the add-on's log with "call-service refused".

## [0.10.8] - 2027-01-02
### Added
- A tick in each alarm, under Alerts, "For what is set to Report": "Also email what there is so far when something is still being detected after 15 minutes". It is on, as before. Untick it to get one email only, when it is over.
### Fixed
- Two emails about one event. After 15 minutes a report said "still going on" although nothing had been detected for a while, and the full one followed minutes later. The first is now only sent while something is really being detected, so you get fewer of them. This is so for the reports of every alarm. Reports of a triggered alarm are not changed.

## [0.10.7] - 2027-01-02
### Added
- "Put in one report" in each alarm, under Alerts, "For what is set to Report": "What happens in one place", as now, or "Everything this alarm sees, in any zone". The second gives one email for everything the alarm saw until it has seen nothing for the minutes you set, for example all animals around the house. Nothing changes until you choose it, and the reports of other alarms stay as they are. Phones are still alerted for each new place. If it goes on for an hour, the next report begins.
- A report with several detections says why they are in one report, under "In one report".
### Changed
- The alarm editor explains better when detections become one report: the same zone within the alarm's minutes, and zones near each other within 1 minute, which you can change on the Reports page.

## [0.10.6] - 2027-01-02
### Fixed
- Reports by email could show a picture from an older report, with the time and camera name of the new one. The pictures in every email had the same names ("picture1", "picture2"), so a phone's mail app could show one it had kept from an earlier email. Each email now names its pictures for itself. The pictures in the PDF and the History were always the right ones. Emails you already have cannot be changed.
### Changed
- "Also show the other cameras in the area" (in an alarm, under Alerts) now also counts for the emails about what is set to Report. Before, those always had pictures from cameras nearby, whatever you chose. An alarm where it is not ticked no longer gets them: tick it to have them back.

## [0.10.5] - 2027-01-01
### Added
- "Only for these zones" on an alarm's light action. The action starts and ends by what is detected in the zones you tick. So one alarm can have an action for each zone or a few zones, with its own off time, "Only run" and lights. With "All of the zones chosen above", a detection in any of them turns on the lights of all of them. With none ticked it is for all of the alarm's zones, as now.
- "Leave these lights out" on an alarm's light action that uses the lights of zones. The editor warns when a group you kept turns on a light that you leave out.
- With a second light action in an alarm, a button ticks the zones that no other light action is for.

## [0.10.4] - 2027-01-01
### Changed
- The zone pop-up has "All on" and "All off" beside Lights, in a zone with two or more lights. Before, one button did both, and it became "All off" only when every light was on, so you could not turn off a zone with only some lights on.
### Fixed
- A light in Fault no longer stops you from turning off the zone's other lights together, in the zone pop-up or with a light icon on the floor plan that is set to switch all lights in its zone.

## [0.10.3] - 2027-01-01
### Added
- Lights of an alarm can go off zone by zone while the alarm is still triggered: "Each zone by itself, also while the alarm is triggered", under "Turn OFF" of a light action that is set to "Only the zone where something is detected". Each zone's lights go off when nothing is detected in that zone any more, after the time you set. Not ticked unless you choose it: until then the lights of a triggered alarm stay on until it is no longer triggered, as now.
### Changed
- Light and siren actions say outright when they end, for everything you chose: for example "Each zone's lights go off 2 minutes after nothing is detected in that zone any more", and what disarming does to them. The text changes as you change the action.
- What an alarm does in Home Assistant starts at once instead of up to 5 seconds late: its lights, sirens and other actions, its alarm panel, and your automations that start from the alarm's triggered sensors. A detection shorter than 5 seconds is no longer missed there. This needs one restart of Home Assistant after the update; until then it works as before.

## [0.10.2] - 2027-01-01
### Fixed
- The search box of the Automation Editor lost the cursor after every letter. You can now type on, and a phone's keyboard stays open, also while the list is refreshing.
- The search box in "Devices to sort out" is kept while you type too. Before, it was replaced at every letter.
- A box you are typing in, in an open automation, no longer loses the cursor when Home Assistant's list of devices changes.

## [0.10.1] - 2027-01-01
### Added
- Each alarm can say what Disarm does to its zones: turn them off, as now, or leave them on. It is in the alarm editor under "Arming and disarming by hand", "What disarming does to its zones". It counts for the alarm's switch in the status overlay and the Alarm Manager, its Disarm button in the zone pop-up, and Disarm on a phone alert. Nothing changes until you choose it. The buttons "Disarmed, zones on" and "Disarmed, zones off" do what they say, and Home Assistant's own alarm panel and your automations still turn the zones off.
### Changed
- The choice for "Disarm for" is in the same place, and says where it counts and that a Home Assistant card can have its own.
- Version numbers go up more slowly: the middle number is now only for a substantial new feature.
### Fixed
- After closing the PIN keypad without a PIN, a dashboard could show an alarm as Disarmed, or a zone as off, for a moment while nothing had changed.

## [0.10.0] - 2027-01-01
### Added
- Lights and sirens of an alarm can be only for the zone where something is detected. "Which lights" and "Which sirens" on the action have three choices: only the ones you tick, only the zone where something is detected, or all of the alarm's zones. More zones join as something is detected in them. Once the alarm is triggered, the zones that joined stay on until it is over. When the alarm is not triggered, each zone ends by itself.
### Changed
- "Which lights" replaces the tick "Use affected alarm zones automatically", which always meant every zone in the alarm. Actions you already have keep doing what they did: ticked is now "All of the alarm's zones".

## [0.9.0] - 2027-01-01
### Added
- Actions for each kind of detection while an alarm is Armed. Under "Reacts to", "Armed, zone on" now has Trigger, Report and Actions. Use Trigger or Report, with or without Actions, or Actions by itself. With nothing pressed the alarm does nothing. For example, a door can trigger the alarm without turning on lights or sirens, and an animal can turn on a light without triggering the alarm.
- An action of an alarm is ticked for "Alarm triggered" or "Armed, not triggered", or both, where it had "Armed, zone on". So a siren that is ticked only for "Alarm triggered" never sounds for something that does not trigger the alarm.
### Changed
- Alarms you already have do the same as before: what is set to Trigger also has Actions, and "Armed, not triggered" is not ticked anywhere until you choose it.
- If something without Actions triggers the alarm, and then something with Actions is seen while it is still Triggered, the actions start then. They go on until the alarm is over.
- The zone pop-up also says when a person would run actions without triggering the alarm, or trigger it without actions.

## [0.8.0] - 2027-01-01
### Added
- How long a detection must last before an alarm counts it, for each alarm, in any whole second from 0. A kind of detection can have its own time. A detection that is too short does not trigger the alarm, sends no report and runs none of its actions; the History lists it under "Too short". "Seen again within" says how long a detection may be lost and still be the same one: 10 seconds unless you change it, and 0 switches it off. Nothing changes until you set a time. Doors, windows and sounds count at once unless you give them a time, and smoke and gas always do. The editor shows how many of the last detections in the alarm's zones would have counted.
- An action of an alarm can run in several situations: tick "Armed, zone on", "Disarmed, zone on" and "Zone off" on the action. So one light action can work whether the alarm is Armed or not, with a siren only when it is Armed.
- Lights of an alarm: "Keep forcing ON until then", as in the Automation Editor. If something else turns them off before the alarm does, they come back on within 20 seconds. Not ticked unless you choose it.
- Sirens of an alarm: "Sound again every" a number of seconds, for sirens that stop by themselves. They sound again until the alarm is disarmed, also when nothing is detected any more. Off unless you choose it. "Silence sirens" on a phone alert ends it too, until the alarm is triggered again. While the alarm is Disarmed a siren sounds once.
- "When this alarm is armed" in the alarm editor: what happens, step by step, and how long it takes until the alarm is triggered.
### Changed
- The alarm editor is a flow of seven sections with arrows: Details, Where, What, Actions, Alerts, Automatic arming, and Arming and disarming by hand. Each opens and closes and says in a line what is set; "Open all" opens every one. The same settings are still there. "Who gets reports" is now "For what is set to Report", under Alerts.
- Times in the alarm editor are set in whole seconds, with a minus and a plus, or typed.

## [0.7.0] - 2027-01-01
### Changed
- Alerts from alarms on an iPhone or iPad say that they come from Overwatch: the name "Overwatch" with a shield next to it, where the Home Assistant icon was. The name of the alarm is now the first line of the text, followed by what was seen and where. This also counts for the alerts about what an alarm reports. Android phones and notifications from your own automations stay as they were.

## [0.6.0] - 2027-01-01
### Changed
- Version numbers now have three parts that each say something. The first is for a major milestone, or a change that needs some setup done again. The middle one is for something new. The last one is for fixes and small tweaks. This version follows 0.05.37.61 and is the same app: only the number is new.

## [0.05.37.61] - 2027-01-01
### Changed
- The Home and Away alarms can be deleted, like any other alarm. A deleted one does not come back after a restart or an update, or when a dashboard that was still open saves an alarm. You can also delete every alarm. A new installation still starts with both. Before you delete one, check what uses it: its reports and alerts stop, its entities leave Home Assistant, and automations, dashboard cards and "Don't pause while one of these alarms is Armed" in other alarms no longer see it. Zones stay as they are.
### Fixed
- If the file with the alarms cannot be read, Overwatch keeps the alarms it last read, instead of going back to only Home and Away.

## [0.05.37.60] - 2027-01-01
### Changed
- The alarm editor says it under "Reacts to" when not everything that is set to Report is emailed, and where to change that. Since 0.05.37.50 an alarm emails only what needs checking, unless "Email about" under "Who gets reports" is "Everything that is set to Report". That also changed alarms that were set up before, which that version did not make clear. The line under "Who gets reports" and the History say it too.

## [0.05.37.59] - 2026-12-31
### Added
- Alarm card in Home Assistant: an option to hide the "Last triggered" notice ("Hide \"Last triggered\""). It shows, as before, until the option is ticked. An alarm that is Pending or Triggered now still shows that on the card.
### Changed
- Alarm card: the timer line starts at the left, in line with the buttons: "Arms again in", the time, then "set by" and who set it. The name stands in a colour of its own, always the same for the same name: Home Assistant indigo, people and others one of purple, teal, pink, brown or olive, never a colour that means something about alarms or zones (new table in the colour chart). On a narrow card "set by" goes to the next line.

## [0.05.37.58] - 2026-12-31
### Added
- History has a new part, "To check": alarms that were triggered, what needs checking, cameras that were offline and time that Overwatch did not run, the same as under "Look at these first" in the Alarm Summary. Tick what you have reviewed, one at a time or with "Tick all shown", and use "Undo" when that was a mistake. Everyone who can open the History shares the ticks and sees who reviewed what, and when.
- Choose what is shown by day, by zone and by kind, and also show what was reviewed or what is ordinary. Each has its pictures and the reason that it is there, and opens its report.
- In the Alarm Summary email, each line under "Look at these first" opens that one in the History after signing in to Home Assistant, and "Review these in HA Overwatch" opens the list.
### Changed
- The History opens on "To check" while something is left to review. It starts with the last two days, and lists at most 30 days.
- The History shows the time at home, the same as the emails, also on a device in another time zone.

## [0.05.37.57] - 2026-12-31
### Fixed
- The Alarm Summary listed detections from before 0.05.37.50 under "Look at these first" whatever they were, also sounds while Sound is unticked under "What needs checking". They now follow the same choices as new ones.
### Changed
- Everything under "Look at these first" has its own line with its own time, instead of "again at 1:11 pm, 1:20 pm and 1 more". A tap on a line goes to its place further down, in the PDF too. Some mail programs do not follow such links inside an email.
### Removed
- The table with how each alarm was when the Alarm Summary was sent, which said nothing about the day. When alarms were armed and disarmed is still in the day itself.

## [0.05.37.56] - 2026-12-31
### Added
- Home Assistant's update page now lists what changed. It shows every version between the one you have and the newest one. When you are up to date, it shows the 20 newest versions.

## [0.05.37.55] - 2026-12-31
### Changed
- The Alarm Summary shows what matters first. Its heading counts the alarms that were triggered, what needs checking and the ordinary visits, and "Look at these first" lists the first two with their times.
- The day is shown in blocks, the oldest first. Each alarm and everything to check has its own block with the reason and up to three pictures. The same again within three hours is one block with both times. The ordinary visits between them are folded into one block: a line for each zone with what was seen and when, and four small pictures.
- The PDF and the History have one line for each visit instead of one for every detection and every time a sensor cleared, with the pictures of that visit.

## [0.05.37.54] - 2026-12-31
### Changed
- Alarm reports and detection reports now start with why you got them: how much it matters (Alarm, Check or Ordinary) and the reason, what triggered the alarm or was reported, why that counts or why no alarm was triggered, how the alarms were, who was home, and how it ended.
- "What happened" replaces the long timeline in these emails: one block for each visit to a zone, with its start and end, how many detections it had and up to three pictures. A word on each block says what it had to do with the report, such as "Led up to it", "Triggered the alarm", "Another alarm" or "Triggered again". The lines that said "cleared" are gone.
- Colours in these reports now say how much something matters: red for an alarm, orange for something to check, grey for the rest.
- The PDF has the same blocks, and then every single detection with all its pictures. The History shows the same facts.
- The Alarm Summary follows in the next version.
### Fixed
- The large picture of an alarm report is now of what triggered the alarm, when a camera saw it. It could be of someone who came by later.

## [0.05.37.53] - 2026-12-31
### Changed
- The alarm editor is grouped by what happens (#196). Nothing is removed and saved alarms stay as they are.
  - "When something is detected" has three tabs: Armed, zone on; Disarmed, zone on; Zone off. Each shows what the alarm reacts to in that situation and what then happens. Armed: delays, "Alert phones at once", its actions and "Report email afterwards". The two Disarmed tabs: who gets reports, and that tab's actions.
  - "Arming and disarming" gathers "Arm when all its zones are turned on" (it was under Zones), "Arms and disarms by itself" (was Automatic level), the pause, the PIN and "Disarm for" (was Timer buttons, with what it does to the zones).
  - "In Home Assistant" shows the alarm's real Home Assistant name first, then the description.
  - Settings for the whole home are no longer buttons inside the alarm's sections: one box at the end opens the Reports page, Settings (Alarm: people and PINs) and the History.
  - Wording: alarms that are triggered together share one report (it said "go off").

## [0.05.37.52] - 2026-12-31
### Added
- Zone Editor: choose where a zone's lights, sirens or cameras show as one icon when zoomed out. With a zone selected, each kind with two or more icons in it has a dashed circle ("Lights, 2 together"). Drag it, with a mouse or a finger, to the place you want; tap it to put it back.
### Fixed
- Merged map icons jumped around while zooming out: a group could appear in one place, vanish, come back somewhere else, or split again further out. Zooming out now only joins icons and zooming in only splits them. A group stands on one of its own icons, the one in the middle of the others, so it is never where none of them is, such as in the middle of a driveway. It no longer moves aside for other icons.

## [0.05.37.51] - 2026-12-31
### Added
- Zone Editor on a phone, upright and sideways (D-116). It fills the screen and shows one page at a time: the list, or a zone or group with large buttons and fields. Drawing a zone or placing something leaves only a bar with the hint, Undo and Done below the floor plan. A door, light, siren or camera has its settings on half of the screen, with its icon in view on the other half.
- "Map" on a phone shows the whole floor plan: tap a zone or an icon to open it. The map moves by itself to what you edit, and is back where it was when you close the editor. With two floors side by side it shows the one you edit.
- Deleting a zone on a phone asks first.

Computers and tablets keep the window as it was.

## [0.05.37.50] - 2026-12-31
### Added
- What needs checking: Overwatch now decides for every detection whether someone has to look at it, and why. "Check" is a person, vehicle, door or window while everyone is out, at night (10 pm to 6 am) or in a zone that is on. The rest is ordinary. Smoke, gas and breaking glass always count. You can change the kinds, the reasons and the hours on the Reports page. The reports will show it from the next versions on.
### Changed
- Far fewer emails: when its alarm is not triggered, a detection is only emailed when it needs checking. This counts for every alarm. To get everything as before, choose "Everything that is set to Report" in the alarm, under "Reports when not triggered". Phone messages do not change, the rest is still in the Alarm Summary, and the History says "No email: nothing in it needs checking".

## [0.05.37.49] - 2026-12-31
### Fixed
- A dashboard on an administrator's HA page could wait forever for Home Assistant after opening (#220). When the browser's sign-in and its first request arrived together, the add-on's connection proxy dropped both, so the dashboard never got its answer. The proxy now reads whole messages whatever way they arrive. It also masks its own sign-in to Home Assistant, as the WebSocket standard requires; a strict server refused it with "MASK must be set".

## [0.05.37.48] - 2026-12-31
### Added
- Alarm card in Home Assistant: options to hide the Armed button, either Disarmed button and the zone list, and to leave the "zones on" and "zones off" words off the buttons (#221). Everything shows, as before, until an option is ticked.
- What "Disarm for" does to an alarm's zones (#222). In the alarm editor, under Timer buttons: "Disarm and turn its zones off" (as before, the default) or "Disarm and leave its zones on". It counts for every timed disarm: the plus buttons on dashboards and on the card, phone alert buttons and the pause when someone goes out. A card can choose otherwise for itself ("Disarm for: zones"). When the time is up the alarm arms again as it was, a Partial alarm with the same zones. The card's choice needs one restart of Home Assistant; until then that card asks for it.

## [0.05.37.47] - 2026-12-31
### Added
- Zone Editor on a touch screen: hold a zone's point to remove it, which needed a right-click before, and tap the first point of a new zone to finish it. "Finish shape" does the same. The hint in the editor says what to do with a finger or with a mouse.
- The floor plan zooms with two fingers. That worked only with two floors side by side.
### Changed
- Zone Editor on a touch screen: a tap adds a point when the finger leaves the screen, so moving or zooming the map no longer adds points or loses the selected zone. A point can be grabbed from beside it, and the map can be moved while a zone is drawn.
- Undo in the Zone Editor also takes back a point or zone moved with a finger.
### Fixed
- Zone Editor: a point that another zone lies over can be moved and removed. On some computers a right-click on a point did nothing.
- Zone Editor on a phone: fields no longer run off the right side of the window, and the floor's settings fit on the screen and can be moved with a finger.

## [0.05.37.46] - 2026-12-31
### Fixed
- Pictures of detections could be gone after about a day, although they are kept for 30: when their folder was full, the oldest day was deleted whole. Now the PDFs of older days go first, which have the same pictures again, then older pictures are made smaller, and only then is a day deleted. The folder may also take more room, 1 to 5 GB, depending on the free space.
- The Alarm Summary took its pictures from the first hours of a busy day, so the rest of the day had none, and an email with more than 400 lines stopped before the evening. Now every event gets a picture before any gets a second one, and lines without a picture are left out first.
- A picture that was deleted says "Its picture is no longer kept". It said "No picture was received".

## [0.05.37.45] - 2026-12-26
### Changed
- Who gets emails about an alarm is now decided only in that alarm, by the email addresses ticked there (D-112). The Alarm Summary is one extra email about the whole home and never turns off another one. "Emails from each alarm" on the Reports page, with its "Summary only" choice, is gone.
- If you had chosen "Summary only", those alarms send their own emails again to everyone ticked in them. For only the summary, untick the email addresses in the alarm.
- The largest email and the address for links are set once, on the Reports page. They were in every alarm, although they count for all of them. How long reports are kept is set only in the History, under "What is kept".
### Fixed
- History: a detection that nobody is emailed about says that no email address is ticked in the alarm and that it is in the Alarm Summary. It said "Nothing was sent", or "Its report is sent when it is over" while it was going on.

## [0.05.37.44] - 2026-12-26
### Added
- An alarm can change its own level (D-111). Under "Automatic level" in the alarm editor you choose a level for four situations: everyone is out, someone is in the area, someone is home at night, and someone is home by day. It is Off for every alarm until you change it, and "Only report" lists what it would have done, and why, on the Reports page without changing anything.
- Someone is in the area when a door you chose opens just after movement inside, or when they just came home. Movement in the area alone never lowers the level. It goes back up after 15 minutes without movement there, or the time you set.
- A change you make by hand holds until everyone leaves, someone arrives, or night starts or ends. The status overlay says so, and says why an alarm is at its level.
- Guests: one switch for the whole home, for 3 hours, until 11 pm tonight or tomorrow, until a time you choose, or until you turn it off. While it is on, the rules go no higher than Disarmed with zones on, except for alarms you allow to be armed. It is in the status overlay and on the Home Assistant card once an alarm has automatic rules, and in Home Assistant as the switch "Guests" with the action `ha_overwatch.guests_until`. Restart Home Assistant once after this update to get them.
- Zone Editor: "Outside", a tick for a garden, driveway or other zone outside. An alarm with only such zones starts with the levels for outside. One that also has zones inside starts with the levels for inside.

## [0.05.37.43] - 2026-12-26
### Changed
- Settings, Zones: "Zone Colours" is now "Detection colours", with "Detection, zone on" and "Detection, zone off", because these are the colours of what is detected, not of the zones themselves. Your colours are kept.
### Fixed
- An open door on the floor plan always has the "Detection, zone on" colour for doors. In a zone that is off it had the other one, which could be the same green as a closed door (D-107).

## [0.05.37.42] - 2026-12-26
### Changed
- Fault is orange everywhere: also in a zone's device list, for merged cameras, in the door log, for a door on the floor plan, and on the Home Assistant card. It was yellow, red or grey there. A door without a sensor stays grey.
- The floor picker shows a floor with zones that are on in blue, like everywhere else, instead of green.
- A lock is red when locked and green when unlocked, everywhere. The door log and the zone pop-up had it the other way round (D-107).
- The padlock beside a door on the floor plan is larger, in the lock's colour and always upright. It was a small emoji with a thin coloured ring.
### Fixed
- A lock that is jammed or that Home Assistant can't reach had an unlocked padlock on the floor plan. It is orange now. A garage door's opener no longer has a padlock.
- A lock chosen as a door's sensor was drawn on the floor plan as a closed door in green while it was locked. It is red now.

## [0.05.37.41] - 2026-12-26
### Added
- Every report starts with "Why you got this": its daily time, the alarm that was triggered, which alarm is set to report what was detected, or that someone pressed "Send one now", "Send a test report" or "Send again". It also says where to change that. The PDF says it as "Why sent" (D-110).
- The Alarm Summary has a "Needs a look" list before the timeline, as the Overnight Summary had: alarms that were triggered, cameras that were offline, and times that Overwatch was not running.

## [0.05.37.40] - 2026-12-26
### Added
- Reports page: "Send a link that opens without signing in", off until you tick it. A report that is too big to email then has some of its pictures and a link to the full report, which anyone who has the link can open. The link has a long random code, opens only that report at the address of Home Assistant, and is deleted with the report. Unticking it stops all links at once (D-109). Restart Home Assistant once after this update, or the page says that links do not work yet.

## [0.05.37.39] - 2026-12-26
### Added
- Each alarm has three levels, one tap each, on the Home Assistant card and in the status overlay: Armed with zones on, Disarmed with zones on, and Disarmed with zones off (D-106). Choose the middle one when you are home but not in that area: the alarm is not triggered, but its zones stay on and its choices for "Disarmed, zone on" count.
- The alarm card shows how many zones are on. Press it to turn single zones on or off: in the card for up to six zones, otherwise in a pop-up by floor.
- Arming an alarm when only some of its zones are off asks what to do with them: turn them on, or leave them off (Partial).
- Home Assistant action `ha_overwatch.set_alarm_level`, for automations. Restart Home Assistant once after this update to use the new level and the zone list on the card.
### Changed
- An alarm you put on Disarmed with zones on stays Disarmed, also with "Arm this alarm when all its zones are turned on" ticked. Arming it, or an automation that turns on all its zones, still arms it.
- Moving between the two Disarmed levels keeps a running timer. Disarming in any other way works as before and turns the zones off.

## [0.05.37.38] - 2026-12-26
### Changed
- The Alarm Summary is one timeline, the oldest first, and looks like the other reports: triggered alarms, detections and alarms being armed or disarmed in the order they happened, with the same coloured words and zone names (D-108).
- Every detection in it has its own line and its own pictures. Detections that were alike are no longer put together, and a triggered alarm has up to four pictures.
- Pictures in the Alarm Summary are smaller copies, so that a busy day fits in one email. The full-size ones stay in the History.
### Fixed
- The Daily Report's last line says where its settings are now.

## [0.05.37.37] - 2026-12-26
### Added
- A colour chart in `docs/DEFINITIONS.md`: which colour every alarm status, zone state and detection has. A test keeps it the same as the app (D-107).
### Changed
- Reports and the Alarm Summary show an alarm's status in the app's colours: Armed is red, Disarmed green, and Partial, Arming and Pending orange. They were blue, grey and brown.
- Lines about an alarm that was armed or disarmed start with that word in its colour.
### Fixed
- In the zone list, the dot of a zone that is on turned from blue to red after a moment, also when nothing was detected. It stays blue now.

## [0.05.37.35] - 2026-12-26
### Added
- Alarm Summary: one email a day about all your alarms, or the ones you choose. It shows what was triggered, what else was detected, each alarm's status and when alarms were armed and disarmed, with pictures and a PDF. It covers the last 24 hours or only the night, and is off until you turn it on (D-105).
- You choose for each alarm whether it emails at once, is only in the summary, or both, separately for when it is triggered and for other detections. One button puts the other detections of all alarms in the summary only. Phone alerts stay as they are.
- The page warns when someone would no longer get any email about an alarm.
### Changed
- Settings, Alarm has a Reports page with everything about reports that is set once for the whole home: the Alarm Summary, the emails from each alarm, the Daily Report and joining detections. The alarm editor has a link to it.
- The Daily Report's address, time and text moved there from Settings, Zones. What you had set stays.
- "Joined reports" is now called "Joining detections".
- The overnight summary is part of the Alarm Summary. If you had it on, it goes on for the same hours, people and zones, and now also has what your alarms reported.

## [0.05.37.34] - 2026-12-26
### Added
- Detection and Alarm Reports show when something in them armed or disarmed another alarm, and why: "Outside alarm disarmed for 15 minutes, because Side Door opened". A Detection Report also shows when its own alarms were armed or disarmed meanwhile (D-104).
- A Detection Report shows where someone probably came from and went to, also when no alarm reports that zone: what the zone next to it detected just before or after, in a fainter colour. It never causes a report or an alert by itself.
### Changed
- An alarm that paused says so in its report: "disarmed - for 15 minutes, because Side Door opened".
- A report with a path and only one picture shows that picture once, large.

## [0.05.37.33] - 2026-12-25
### Added
- The Daily Report starts with Problems: what went wrong in the last day with your alarms, your automations and Overwatch itself. Each problem is listed once, with how often it happened and what you can do about it (D-103).
  - Alarms: an alert or report that could not be sent, actions that failed, a siren that could not be silenced, someone to notify who is no longer in Home Assistant, a report that nobody gets, and a pause that cannot work.
  - Automations: steps that really failed, and automations that Home Assistant can't use. A run that stopped at a condition is not a problem.
  - Overwatch: errors that stopped it, time that it or Home Assistant did not run, a connection that keeps dropping, files it could not save, and cameras that often give no picture.
- Without problems there is no such list. The report is also sent on a day with only problems.
- `{problems}` and `{problem_count}` for the text that phones and other targets get.
### Changed
- In the Automation Editor's problems, an alarm's own actions are named after the alarm.

## [0.05.37.32] - 2026-12-26
### Fixed
- "Pause when someone goes out" offered sensor groups as movement by their name, also when a group held only a door, so the alarm never paused. Now it looks at what is in the group: only its movement sensors count, never its doors. A group without any is no longer offered, and the editor says so when one is ticked.
### Added
- The log says when a chosen door opened and the alarm did not pause because nobody was seen inside.

## [0.05.37.31] - 2026-12-25
### Added
- Alarm editor, Zones: "Arm this alarm when all its zones are turned on". It is ticked, as it always worked. Untick it to have the zones on while the alarm is Disarmed, so that the "Disarmed, zone on" reports and actions can be used, also for an alarm with one zone (D-102).
- "What it reacts to" says so when an alarm's "Disarmed, zone on" choices are never used.

## [0.05.37.30] - 2026-12-25
### Changed
- The whole app uses the words from `docs/DEFINITIONS.md` (D-099). Only alarms are Armed, Partial or Disarmed. Zones are On or Off, and Detecting or Clear. An alarm is triggered and no longer "goes off". Names of entities in Home Assistant stay, so your automations keep working.
- A zone's switch is blue when the zone is on and grey when it is off. Red and green are left for alarms. The bar at the top says how many zones are on.
- Zone pop-up: On and Off buttons, "Off for" a time, and a button to arm or disarm each alarm covering the zone.
- The Home Assistant card says which zones are off when an alarm is Partial. Refresh the browser if it still shows the old words.
- Reports say "zone on" or "zone off", and "Alarm Incident Report" is now "Alarm Report". Change a mail rule that looks for the old subject.
- Phone buttons for a zone say "Turn off" instead of "Disarm".
- Devices: a siren is Sounding or Silent, a sensor Detecting or Clear, a door Open or Closed. A device you leave out of a zone is Ignored, before "ghosted", and one that Home Assistant can't reach is in Fault, before "unavailable".
### Added
- Zone pop-up: "If a person walks in now" says which alarms would be triggered, send a report or run actions.

## [0.05.37.29] - 2026-12-25
### Fixed
- One detection report could hold things that had nothing to do with each other, such as an animal in the back yard and someone at the front door minutes later, when one alarm covers both zones. Now a report is about one place, and on from there when someone goes to a zone nearby soon after. Everything else gets its own report (D-101).
### Changed
- Shorter subjects and PDF names: "Detection Report: Person - Multiple Zones, 8:34-8:47pm 25 Dec". Alarm reports and the overnight summary write the time in the same way.
### Removed
- "(perhaps a person)" in the title when a camera reports an animal and a person together. The timeline still says that a person was detected too.

## [0.05.37.28] - 2026-12-25
### Added
- "Also turn off when "Only run" ends" under Turn OFF, for devices in automations and lights in alarms (D-100). A light set to run only in daylight then goes off at sunset even if someone is still in the room. It is off until you tick it, so nothing changes for existing lights.

## [0.05.37.27] - 2026-12-25
### Added
- The alarm editor has a third set of choices for each kind of detection. Beside "Armed, zone on" there is now "Disarmed, zone on" and "Zone off", so a zone you turned off can stay quiet while a Disarmed alarm still reports (D-099).
- "Actions" can be chosen beside "Report" for "Disarmed, zone on" and for "Zone off", and each has its own list of actions. Before, one list ran for both, and only for kinds of detection that trigger the alarm.
- A page with what every word in the app means: `docs/DEFINITIONS.md`.
### Changed
- In the alarm editor, an alarm is "triggered" and no longer "goes off", the red choice is "Trigger" instead of "Alarm", and zones are on or off. The rest of the app follows in the next updates.
- Your alarms keep working as they did. Their old choices are shown in the new columns.
- "Either way" is called "Always" and is shown only for alarms that use it.

## [0.05.37.26] - 2026-12-25
### Added
- A detection report shows the status of each alarm that reported it, how it changed meanwhile, and where that alarm detected something. Other alarms that cover the zones are named too. Each line of the timeline and each stop of the path says which alarm it concerns (D-098).
### Changed
- The timeline of a detection report has a line for each thing that happens, with its own time, also when a sensor clears. What was detected is a coloured label, detected is red and cleared is green. Alarm reports use the same labels, and say "cleared" instead of "no longer detected".
- The pictures of the path are in the timeline as well, in detection reports and alarm reports.
- Shorter names: "Detection Report: Person - Multiple Zones, 6:56 pm to 6:57 pm, 25 December 2026". The PDFs of all reports are named the same way.
- When a camera gives no picture, the report names the camera whose picture is used and says where it is.

## [0.05.37.25] - 2026-12-25
### Fixed
- A merged camera showed only still pictures when its chosen source has no live video in Home Assistant, as UniFi Protect does for some cameras of other brands. Live video, and pictures taken from it, now come from the other source. The camera's settings in the Zone Editor say so.
### Added
- "These look like one camera": with three or more cameras, untick any that is not the same. It stays separate and is not suggested again. When a camera has two lenses, the card says that both views stay.
### Changed
- "These look like one camera" suggests a source with live video first.

## [0.05.37.24] - 2026-12-25
### Fixed
- Alarm and detection reports: far fewer "it did not answer in time" (D-097). Busy cameras got 6 seconds to answer and were then asked again from the start, which made them busier. They now get 12 seconds, longer than Home Assistant itself waits, and one that is late is not asked again.
- When a camera has not answered after 2.5 seconds, the report also asks for a picture from its small stream, or that of the other copy of a merged camera. That is used only when no better one comes. Another camera in the zone is only asked when this one does not come either.
- While pictures for a report are being taken, dashboards load at most two snapshots at once instead of six, and two reports that want the same camera share one request.

## [0.05.37.23] - 2026-12-25
### Fixed
- A detection could be missed without a word when its zone was Armed but its alarm was Disarmed. What is set to Alarm while Armed could not set the alarm off, and "Report" while Disarmed did not count because the zone was Armed. It is now reported (D-096). When another alarm goes off for the same detection and already tells the same people, there is no report as well.

## [0.05.37.22] - 2026-12-25
### Fixed
- "Joined reports" kept asking about stairs. Several sensors going on within seconds counted as several times, and it went on asking after the stairs were known. One walk now counts once, it takes five walks on three different days before it asks, and one yes is enough for two floors. Answers already given are kept.
### Changed
- The questions about stairs are in one short list, with "Stop asking about stairs". The page and its button say that they are for the whole home, not for one alarm.

## [0.05.37.21] - 2026-12-25
### Fixed
- A merged camera could show twice. This happened when an old, offline entry of the camera was added to the merge later: it was taken for a second view, and showed the picture of the first. It is now "Offline, not used", as when it is there from the start. Merges that have this are put right by themselves within a minute of the update.

## [0.05.37.20] - 2026-12-25
### Added
- Overnight summary (D-095): one email each morning about the night, with a PDF. It says how many events there were and when, which zones saw nothing, and shows each path as a strip of pictures. The same path taken more than once is shown once, with its times.
- "Needs a look" at the top names alarms that were triggered, who disarmed them, cameras that were offline and any time Overwatch itself was not running.
- It is off until you turn it on, on the page "Joined reports": who gets it, from and until when (8:00 pm to 6:30 am at first), which zones, and whether it is also sent when nothing happened. Indoor zones are only in it when you tick them. "Send one now" sends one about the last hour.
- The summary is in History, where it can be sent again.
### Changed
- While the summary is on, the cameras of its zones take a picture when they detect a person, animal or vehicle at night, at most one in 30 seconds.

## [0.05.37.19] - 2026-12-25
### Fixed
- Incident reports went missing while a sensor group, such as "Doors and Motion", was on in a zone that was not armed. With a door left open there, no alarm with an incident report recorded or emailed anything until the door closed. Phone alerts and sirens were not affected.

## [0.05.37.18] - 2026-12-25
### Added
- One report for one walk (D-094). When someone goes from one zone to the next, also when the zones belong to different alarms, the detections become one event and one Detection Report. Its title names the zones in order, for example "Person: Carport, Driveway, Street Gate and back".
- Such a report starts with the path: numbered stops with one picture each, and in the PDF the path on your floor plan. Everything else is in the timeline below it. A report about one zone looks as before.
- When people are seen in two places at once that nobody could be in at the same time, the report says "Probably two people" and shows two paths. A path is a guess from times and from which zones are next to each other, and the report says so.
- Incident Reports show how someone got to the alarm: the zones they came through in the ten minutes before, of any alarm, on the floor plan and with a picture of each. This goes with "Include this alarm's disarmed zones". For these pictures, a camera in a Disarmed zone takes one when it detects a person, animal or vehicle while an alarm with a report is on; unused ones are deleted after half an hour. The phone alert still comes at once.
- "Joined reports", a page for administrators. Zones that touch on the floor plan count as next to each other; tap a zone to correct that. Overwatch suggests stairs when someone is often seen on one floor and then the other, and joins them only when you say yes. You also set the longest time between two zones, and for each person whether they get the whole event or only the part from their own alarms. Open it from "Reports without an alarm" in the alarm editor, or from a zone in the Zone Editor.
### Changed
- A phone gets one updating notification for an event over several of its alarms, instead of one for each alarm.

## [0.05.37.17] - 2026-12-25
### Added
- Detection Reports name the alarm they come from, in the subject, at the top and in the PDF.
- When something is detected, the other cameras in the zone and its zone group that the alarm covers take a picture too, up to three (D-093).
- A detection says what else was detected in its zone at that time but is not set to be reported. If a camera reports an animal and a person together, the title says "Animal (perhaps a person)".
### Changed
- Detection Reports have fewer pictures: one for each detection and at most one later one from each camera, best while someone was there. A door that stays open is no longer photographed every minute. At most 10 pictures in the email and 20 in the PDF.
- A PDF's file name has the time and the alarm's name, for example "Detection report 2026-01-05 10-30 Night.pdf". Incident report PDFs are named the same way.
### Fixed
- Detection Reports: pictures stand below the right line. One taken after later detections has a line of its own, so the times run on from top to bottom. The time at the top is that of the first and last detection.
- Someone detected just after a door opened had only the picture of the door opening. They now get one of their own as well.
- After Home Assistant restarts, Overwatch connects within a few seconds. It could take over half a minute, in which detections were noticed late and their pictures came too late.

## [0.05.37.16] - 2026-12-25
### Added
- History (D-092): a page with every alarm that was triggered, every detection report and every Daily Report, newest first. It has its own button in the sidebar, for administrators only; paired tablets do not have it.
- An entry shows its pictures, what set the alarm off, who disarmed it, the timeline, its PDF, and who was sent what. A report that could not be sent says why and when it is tried next, and "Send again" sends it to those who missed it, or to everyone.
- Alarms that do not send a report are listed too, without pictures. An alarm is in the list from the moment it is triggered.
- "What is kept" sets how long the list is kept (12 months unless changed) and how long pictures and PDFs are (30 days, as before). Reports from before this version are listed with their PDF only, if it is still there.

## [0.05.37.15] - 2026-12-25
### Added
- One camera from several integrations (D-091). When the same camera is in Home Assistant more than once, for example through UniFi Protect and Reolink, Overwatch says "These look like one camera" in the Zone Editor and on "Devices to sort out", with both pictures. "Merge into one" opens a page with the best options already chosen; nothing is merged until you confirm. "Not the same camera" is remembered.
- Overwatch finds them by serial number or network address, or because both report the same things within a second or so of each other, again and again. It compares detections as they come in, which puts no load on the cameras. You can also choose the other copy by hand in the Zone Editor.
- A merged camera is one device in the Zone Editor, the camera grid, pop-ups, alarms and reports. If the source of its picture goes offline, the other one takes over until it is back, and the Zone Editor says so. A detection that both report counts once in alarms, reports and generated automations.
- Its name, picture source, low resolution version and detection source can be changed later. "Separate again" puts the zone's cameras and sensors back as they were.

## [0.05.37.14] - 2026-12-25
### Fixed
- Detection Reports: a detection no longer comes without a picture or a word about it (D-090). When its camera gives no picture within 4 seconds, another stream of that camera or another camera in the zone is asked too, and used if the camera gives none at all. The report says so, and why, also when there is no picture at all.
- Two detections of one camera within 8 seconds: the second had no picture. It now shares the first one's.
- A picture that is cut off while it arrives counts as failed at once. It was waited for forever.

## [0.05.37.13] - 2026-12-25
### Changed
- A sensor that only reports on its own device, such as whether it is connected, its battery or a problem, no longer lights its zone or starts automations and cameras through that zone (D-089). Alarms already ignored these sensors. An automation that names such a sensor itself still works, and the zone still shows Fault when the sensor is unavailable.
- Zone pop-up: these sensors say "Connected", "Battery OK" or the like, no longer "Detected" in red.

## [0.05.37.12] - 2026-12-25
### Changed
- Zone Editor: a device that only reports on itself, such as whether it is connected or its battery is low, is under "Device status" and no longer under "Motion and other sensors". It says "Connected" or "Battery OK" in place of "Detected" or "Clear", without a red dot. Alarms already ignored these sensors (D-088).

## [0.05.37.11] - 2026-12-25
### Added
- Zone Editor: each camera in a zone's device list says where it comes from, such as UniFi Protect or Reolink. If Home Assistant has the same camera from more than one integration, its rows say "Same camera as" and the other one (D-087).

## [0.05.37.10] - 2026-12-25
### Added
- Alarm editor, "What it reacts to": Sound, with Alarm, Report or Nothing like the other kinds (D-086). It covers what a camera or sensor hears, such as talking, barking, crying or glass breaking. It is on Nothing for every alarm until you change it.

## [0.05.37.09] - 2026-12-25
### Fixed
- A camera or other device with "gate", "door", "dog", "car" or a similar word in its name no longer has all its sensors taken for that thing (D-085). Barking, talking, a low battery or darkness at a camera called "Front Gate" counted as a door opening and could set off an armed alarm, and movement there counted as a door instead of motion. What Home Assistant says a sensor is now comes first, then what the sensor itself is called on its device.
- Sounds, batteries, tampering and connection sensors never set off an alarm. Smoke and gas alarms heard by a camera still do.
- Devices to sort out: a camera's sound sensor is no longer offered as a door sensor.

## [0.05.37.08] - 2026-12-25
### Changed
- Camera grid: a camera that Home Assistant has once for each quality has one tile, not one for each. It is the high resolution one, or its low resolution version if one is chosen in the Zone Editor. If you pin both, both stay.
- Status bar and its list of zones: such a camera is counted and listed once, and its switch covers all its channels.

## [0.05.37.07] - 2026-12-25
### Fixed
- Zone Editor: the number of devices to sort out also shows on a zone's group and in the list of floors, and a line above the zones names the other floors that have some. Before, a closed group or another floor hid it, so the sidebar showed a number while no zone seemed to have one.
- The number on the sidebar sits beside the middle of the "Devices to sort out" button. It was in the corner next to the Zone Editor button, and looked like it belonged to that.

## [0.05.37.06] - 2026-12-25
### Changed
- Zone pop-up: a camera that Home Assistant has once for each quality is listed once, by its plain name. View opens the high resolution one, or another one while that is unavailable.
### Added
- The camera pop-up and full screen show HD or SD in the corner, like the camera grid.
### Fixed
- Camera grid: a low resolution camera that is in a zone by itself says SD. It said HD.
- Camera page (`cameras.html`): clicking a camera opens it again; the map's drag code took the click.

## [0.05.37.05] - 2026-12-25
### Fixed
- Pictures in alarm and detection reports that were partly smeared or solid green (D-084). They came from the camera's live video when part of it was lost on the way, which Home Assistant does not notice. A picture from live video is now used only when a second one confirms it. If none is good, the report has the camera's own still picture.
- Phone alerts: a partly green picture is skipped in the live pictures after opening an alert.
- A report picture from live video has the time it was taken, not the time it arrived.
### Changed
- Detection Reports, email and PDF: every detection has one picture as wide as the page, the first sharp one. Further pictures of it are small, below it.
- Detection Reports: pictures are asked for before those of dashboards, and the live video sooner, so they are closer to the moment of the detection.
- Restart Home Assistant once after this update: the check runs there.

## [0.05.37.04] - 2026-12-25
### Changed
- Zone Editor: a zone's HA Area list is sorted A to Z, and you can type in the box to search it.

## [0.05.37.03] - 2026-12-25
### Added
- Detection Report emails come with the report as a PDF, like alarm incident reports. It has every detection, also when the email shows only some, and as many of the pictures as fit in the largest email you allow.

## [0.05.37.02] - 2026-12-24
### Removed
- Detection Report email: the line at the bottom that said where its settings are.

## [0.05.37.01] - 2026-12-24
### Fixed
- An alarm's lights with "Only run" set, such as only at night, go off when the alarm is over even if that no longer holds by then, for example after sunrise (D-083). They stayed on.
- If "Only run" kept the alarm from acting on a light, the alarm leaves it alone. Before, it turned the light off if "Only run" held at the end.
- Alarms made earlier are updated in Home Assistant after the add-on starts.

## [0.05.37.00] - 2026-12-24
### Added
- Action sets (D-082): give a list of actions a name, such as the front lights and a camera, and add it to any alarm or automation. Change the set once and every alarm and automation that uses it is updated in Home Assistant.
- The set says what to turn off and how long after it is over. Each alarm or automation says when the set starts, when it may run, and when it is over: for an alarm when it clears or is disarmed, for an automation when what started it has cleared or after a set time.
- When two sets, or two places that use one, turn on the same light, siren or switch, it stays on until the last of them is over.
- The Automation Editor has a list of action sets, with what each does and where it is used. "Make a set from this alarm's own actions", and the same for an automation, turns actions you already have into a set.
- Deleting a set that is in use asks whether each place gets its own copy of the actions, or the actions are removed everywhere.
### Fixed
- Alarm editor: each response action's card is drawn beside the one above it, not inside it.

## [0.05.36.99] - 2026-12-24
### Fixed
- Lights no longer stay on when the time for them ends while they are on (D-081). With "Only run" set to night, a time range or a toggle, or with a condition on the automation, a new detection just after that moment cancelled the turning off, and nothing turned the light off later. Now it goes off once its source has stayed clear for the set time. If something else has turned the light off and on again meanwhile, it is left alone.
- "Turn OFF after fixed time" had the same fault when another action in the same automation turns off when its source clears.
- Automations made earlier are updated in Home Assistant about a minute after the add-on starts, except ones that were changed in Home Assistant itself: open and save those.

## [0.05.36.98] - 2026-12-24
### Changed
- Zone Editor: the device list is easier to read (D-080). Devices are grouped by kind (cameras, doors and windows, sensors, lights, sirens), each with its own coloured icon, and an opened device's parts are set in on a darker background.
- A camera's detections are small buttons named Person, Vehicle and so on, in place of a full row each. Tap one to ignore it or use it again, or use "Ignore all" and "Use all". A detection going on now has a red dot, and one in fault says so.
- Entity IDs are hidden until you tap "Show entity IDs".
- The low resolution version of a camera is chosen from a list of its own channels, or "Another camera".

## [0.05.36.97] - 2026-12-24
### Changed
- In automations, "Away" now means anywhere but home (D-079). Someone at another place that Home Assistant knows, such as Work, counted as neither home nor away, so "arm when everyone has left" did not run while they were there. Someone whose location is not known still does not count as away, and going from one place to another does not count as leaving again.
- Automations made earlier that use Away are updated in Home Assistant about a minute after the add-on starts, except ones that were changed in Home Assistant itself: open and save those to have the new meaning.

## [0.05.36.96] - 2026-12-24
### Added
- Automations follow the home (D-078). When a zone, group, floor or device is added, removed, moved or renamed, Overwatch updates the automations it affects in Home Assistant by itself, within seconds. Before, that happened only when someone opened the automation and saved it. The same goes for an alarm's lights and sirens set to follow its zones.
- Automation Editor: a ticked floor, group or zone stays ticked and covers what is added to it later, in every list of tick boxes: zone, sensor and door triggers, armed conditions, and light, siren, camera and Arm/Disarm actions. Before, floors were never remembered, and a new zone or device showed its floor or group as only partly ticked.
- Automation Editor: an automation that was changed in Home Assistant itself is marked in the list and is not updated by Overwatch. Saving it asks first, and "Export all" leaves it out.
- Arm/Disarm action: "All zones, also any added later".

### Changed
- Ticking every zone one by one is not the same as ticking the floor or group: only the floor or group takes in later additions, as in the alarm editor. The floor or group then shows as partly ticked. Automations saved before stay as they are in Home Assistant until you save them or something in them changes; to have one take in new zones on a floor, tick that floor and save.

### Fixed
- An automation triggered by a group no longer starts twice for one detection, and starts for each zone in the group, also while another of its zones is still triggered.
- "Zone armed" triggers and conditions on a group look at its zones. They looked at the group's own switch, which stays off when the zones are armed one by one.
- With one of the trigger types unticked, a zone's doors still start the automation.
- A light, siren or camera ticked by itself is kept when another zone is ticked as a whole. It was dropped on saving.
- Ticking a single sensor under a zone in a zone trigger now does something: only that sensor starts the automation.
- Camera view actions no longer send cameras to a service that cannot switch them, and offer zones that are in no group.
- An automation whose zones have all been deleted does nothing.
- The ON/OFF button only switches the automation. It also sent it again, which undid changes made in Home Assistant.
- Renaming a zone or group updates automations also when the Automation Editor has not been opened, and no longer sends every automation again.
- Saving an automation just after Overwatch starts no longer empties its device lists.
### Fixed
- The automatic check no longer fails now and then when the random characters in its PIN test happen to contain the test PIN. The add-on itself is unchanged.

## [0.05.36.95] - 2026-12-24
### Changed
- The Automation Editor says what went wrong in plain English: which device did not do what it was asked, why, what to check, how often it happened and whether it has worked since. When Home Assistant only says that one of several lights did not answer, Overwatch works out which. The original message is under Technical details.
- Each automation shows when it last ran and what came of it. If a condition stopped it, it says which one, for example that someone was still home.
- Clear forgets a problem until it happens again. A problem also goes by itself after a day of working, or after 7 days without happening.
### Fixed
- An automation that did nothing because a condition was not met was counted as an error. It is normal and no longer listed. The old error log is discarded.
- Problems show within about a minute. They were read from a file Home Assistant writes only when it shuts down, so new ones were missed and old ones looked current.
- On a phone the Automation Editor's list, buttons and Diagnostics fit the screen, and names are no longer cut off.

## [0.05.36.94] - 2026-12-23
### Added
- Alarm editor: "What it reacts to" replaces "What sets it off" (D-076). For each kind of detection (person, animal, vehicle, motion, door, window, smoke, gas) choose Alarm, Report or Nothing while its zone is Armed, and Report or Nothing while it is Disarmed. Report tells people without setting off the alarm: no Triggered state, sirens, lights or critical sound.
- Alarm editor: "Reports without an alarm" sets who is notified and who is emailed, with camera pictures, and has a test button. Everything seen until nothing has been seen for 5 minutes (adjustable) is one report. It can be limited to night, to a toggle, switch or sensor being on or off, and to chosen people being home or away. When more than one limit is set, all must hold.
- Existing alarms react as before, and send no such reports until you choose them.

## [0.05.36.93] - 2026-12-23
### Changed
- Door icons on the map are redrawn as floor-plan symbols (#29, round 2), so each type reads without a label. A hinged door is one solid leaf with its swing drawn as a quarter circle: faint when closed, filled when open. A double door has two leaves, each with its own swing. A sliding door has two panels on tracks; open, one has slid over the other, the gap is dashed and an arrow shows the way it went. A roller or garage door is a slatted curtain when shut and is drawn raised inside, dashed, when open. Doors already on the map keep their position, size, angle, hinge side and the room they open into. Zoomed far out, a small status dot is added so the door stays visible.
- An open door in an Armed zone now has a still glow instead of moving rings, which hid the door and redrew every map icon ten times a second.

### Fixed
- A door whose sensor Home Assistant reports as unavailable or unknown shows grey (Fault), not green as if closed.

## [0.05.36.92] - 2026-12-23
### Added
- Automation Editor: suggestions above the list (#85), when what is set up calls for them. "Smoke and gas, armed or not" appears when a zone has a smoke or gas sensor that no automation acts on while Disarmed, and opens the Templates form filled in to sound that zone's sirens (or notify, if it has none) for smoke and gas only, Armed or not. "Arm when everyone has left" appears when there are people in Home Assistant and nothing arms the Away alarm when they leave, and opens a new automation in the editor, unsaved. Nothing is made until you press Create or Save. "Not now" hides a suggestion on that dashboard.

## [0.05.36.91] - 2026-12-23
### Fixed
- Zone Editor: a tap on the map never takes you out of editing a zone's points (D-075). This undoes 0.05.36.87, where tapping another zone switched to it. A tap on another zone, on empty map or on a map icon no longer leaves the zone; a tap outside the zone adds a point as before, and a drag still pans. Only Done Editing, the zone list, closing the editor or another editor button ends it.

## [0.05.36.90] - 2026-12-23
### Added
- Automation Editor: a Templates button (#21). Pick "turn on the zone's lights", "sound the zone's sirens" or "send a notification", untick zones to leave out, choose what may trigger it (person, vehicle, animal, smoke and so on), whether the zone must be Armed, Disarmed or either, optionally only at night, and how many minutes after the zone clears the lights or sirens turn off. Lights and sirens make one normal automation per zone that has them, named "Lights on: Front Yard" and so on, and skip zones that already have one. A notification opens in the editor for you to pick who gets it. Nothing you already have is changed.

## [0.05.36.89] - 2026-12-23
### Added
- Automation Editor: a warning above the actions when two actions work on the same device, or when another switched-on Overwatch automation does something else to it, such as one unlocking a door that the other locks (#24). It counts the lights, sirens and cameras that a picked zone, group or floor brings in. It only warns; nothing is changed.

## [0.05.36.88] - 2026-12-23
### Added
- Automation Editor: a copy button (⧉) on each automation (#22). It opens a new automation with the same triggers, conditions and actions, named "(copy)", with its own ids, so saving it never changes the original. Nothing is saved until Save.
### Changed
- "Zone flash for doors and windows" now defaults to Always, so zones flash for doors and windows as they did before 0.05.36.86. When Armed and Never stay available on each dashboard (the owner's choice).

## [0.05.36.87] - 2026-12-23
### Changed
- Zone Editor: while editing a zone's points, tapping another zone switches to editing that zone (#30). It used to do nothing. A tap right beside the edited zone's own edge (within about 24 px) still adds a point, so neighbouring zones can still meet. Points are saved as they change, so nothing is lost by switching.
- New map icons are named with Home Assistant's friendly name instead of the entity id, and the door Open/Lock question names the door the same way (#30).

## [0.05.36.86] - 2026-12-23
### Added
- Roller door type for door pins (#29), for a garage: the drum inside the opening, a slatted curtain when shut, a dashed line when open. Zone Editor > door > Door type > Roller.
- Settings > Zones > Floorplan Behaviour > "Zone flash for doors and windows" (#29), per device: When Armed (default), Never or Always. When only a door or window is open, the door on the map shows it; with When Armed a Disarmed zone stays clear. The zone still counts as Triggered and its cameras still show.
- The zone whose pop-up is open has a faint dashed outline on the map (#29).
### Fixed
- An open sliding door now looks open: the panel slides past the opening along the wall (#29). It used to move a few pixels and look shut. Its "Slides to" side is set in the Zone Editor.

## [0.05.36.85] - 2026-12-23
### Added
- Door and lock log (#33). The Log panel has a Doors tab that lists every door, gate, garage door and lock in a zone or door pin as it opens, closes, locks or unlocks, with the date and time and who did it where that can be known: the person or automation Home Assistant names, the dashboard it was pressed on, a lock's own record (such as a keypad user), or "at the lock, or by its own app". A door sensor that goes offline is logged as a Fault, and coming back is not logged as a close. The add-on keeps 30 days, so every dashboard shows the same log and it survives a restart. Nothing runs while the tab is closed.

## [0.05.36.84] - 2026-12-23
### Added
- Disarm one zone for a while (#83). The zone pop-up has "Disarm for 15 min, 30 min, 1 h". While it counts down the pop-up shows "Arms again in", with buttons to add 15 minutes, arm now, or keep it Disarmed with no timer (∞). The status overlay shows the time left beside the zone. The timer runs on the add-on, so every dashboard shows it and it carries on after a restart; it waits while Home Assistant is not connected rather than act on missing information. Arming the zone, or an alarm that covers it, by any means cancels the timer. A zone that asks for a PIN asks for it here too. No switch is renamed or added.

## [0.05.36.83] - 2026-12-24

### Changed
- An alarm's phone alert sounds once for each event. When something moves on to another zone within 5 minutes, the same notification is updated without a sound and lists every zone, the newest first. A person always sounds, also in a zone where something else was seen before. Emails are sent only when an alert sounds.

## [0.05.36.82] - 2026-12-24

### Fixed
- Phone alerts and "Last triggered" said "Motion" for a sensor group with an open door in it. They now name what in the group is on, such as "Door open in Garage. Screen Door", as the incident report already did.
- Arming a zone whose door or window was already open set the alarm off at once when that door was part of a sensor group. It now waits until the door closes, as for any other door, and still goes off for anything else in the group. The check before arming lists that door too.

## [0.05.36.81] - 2026-12-23
### Changed
- Status overlay: turning a camera off under a zone now hides it in that zone only (#20). A camera in two zones still shows when its other zone triggers, and its row says "Off here". Every dashboard follows, because it is kept with the zone. Turning it on again under the zone also turns on its own switch if that was off. A zone's or area's camera button that turns cameras on clears these. The camera's own Home Assistant switch still turns it off everywhere, and no switch is renamed or added.

## [0.05.36.80] - 2026-12-23
### Fixed
- Automation Editor: the ON/OFF button on each automation did nothing (#23). It looked for the automation through a Home Assistant address that does not exist, so it never found it. It now turns the automation on or off in Home Assistant, and says so when Home Assistant does not.
- Automation Editor: ON or OFF now follows the automation in Home Assistant, also when it was switched there, instead of what it was when last saved.

### Changed
- Automation Editor: the list is sorted A to Z, with numbers in order ("Alpha 2" before "Alpha 10").

## [0.05.36.79] - 2026-12-24

### Fixed
- Alarm editor: saving or deleting one alarm could undo changes made to other alarms on another dashboard since the page was opened. Only that alarm changes now, and if the same alarm was changed elsewhere you are asked first.
- Alarm editor: saving an alarm dropped a chosen siren, light, script or automation that was hidden or missing in Home Assistant at that moment. It now stays chosen, and is listed so it can be unticked.

### Added
- The add-on log says when a save changes which actions an alarm has.

## [0.05.36.78] - 2026-12-23

### Fixed
- An alarm that stayed triggered for hours held back the incident reports of the other alarms: anything they detected was added to its report, which only comes after 15 minutes and again when that alarm ends. An alarm that goes off more than two minutes after the others now gets its own report, sent when it is over.

## [0.05.36.77] - 2026-12-23
After this update, restart Home Assistant once, so a renamed zone keeps its state.

### Fixed
- Two zones or groups could get the same name, and then shared one Home Assistant switch, so arming or disarming one also changed the other (#131). The Zone Editor now refuses a name whose switch is already used by another zone, group or floor, or by the master switch, and says which one. A name that is refused goes back to the one it had before. New zones and groups are called "New Zone 2" and so on when "New Zone" is taken. No existing switch is renamed.
- The Zone Editor lists, above the zones, any zones or groups that already share a switch, so one of each pair can be renamed.
- Renaming a zone showed an error, and its new Home Assistant switch started armed whatever the zone was before (#60). The new switch now starts armed or disarmed as the old one was.

## [0.05.36.76] - 2026-12-23

### Fixed
- The Zone Editor jumped back to the top every few seconds while devices changed state. Live changes now update the states in place, without redrawing the editor, and a redraw keeps your place.

## [0.05.36.75] - 2026-12-23

### Changed
- Zone Editor: one list of the zone's devices in place of the five tabs (Sensors, Cameras, Lights, Sirens, Doors & Windows). Each Home Assistant device has one row, with its state in words. Tap a row to see its parts, such as a camera's detections, and the settings of a camera or a door.
- Devices from the zone's Home Assistant area have a switch: on is used, off is ignored (ghosted). Switching off a device covers all its parts, or do it for one part. Devices you added by hand are listed apart, with Remove.
- One search box adds a device of any kind and finds it by name as well as by id. "As" sets what to add it as, for example a switch that sounds a siren.
- Removing a door or window from a zone keeps it in the other zones that use it.

### Fixed
- Adding a door that another zone uses already made a second copy of it. Both zones now share it.
- A device you added by hand that had been ghosted could not be brought back.

## [0.05.36.74] - 2026-12-23

After this update, reload every dashboard. One that still runs the old version keeps adding devices by itself.

### Added
- Devices to sort out: one page with every new device, each with Add and Ghost. It also lists devices that moved or are gone in Home Assistant (move, remove or keep) and devices that are in no zone. A yellow number on the sidebar shows admins how many are waiting.
- Zone Editor: "You decide" shows the same for the selected zone, with Add all, and the zone list shows how many each zone has.

### Changed
- No device joins a zone by itself any more. Sensors, cameras, lights and sirens used to be added automatically; now they wait like doors and windows. A waiting device cannot trigger an alarm until you add it.
- The Daily Report lists every waiting device under "Needs action".

### Removed
- The Sync button in the Zone Editor. New devices show up without it.

## [0.05.36.73] - 2026-12-23

### Fixed
- Alarm card in Home Assistant: a button that needs a restart of Home Assistant after an update showed "Action ... not found". It now says to restart Home Assistant once.

## [0.05.36.72] - 2026-12-23

### Changed
- Sync in the Zone Editor only adds what is missing from the zone's Home Assistant area. It no longer removes devices you added by hand, or shows hidden ones again. Take a device out of a zone with its own remove button.
- Choosing another Home Assistant area for a zone now asks whether to remove the old area's devices, as removing the area already did.

### Fixed
- Removing a zone's Home Assistant area deleted doors that other zones use too. They now stay in those zones.
- Daily Report: a device you added by hand from another area is no longer listed under "Needs action" as moved.

## [0.05.36.71] - 2026-12-23

After this update, restart Home Assistant once, then reload the dashboards.

### Added
- Alarm card in Home Assistant: a tick box beside "Last triggered" acknowledges it. The line fades out on every Home Assistant and Overwatch dashboard until the alarm is triggered again. Automations can do the same with the new action "Acknowledge last trigger".

### Changed
- The alarm card is much smaller: the countdown sits beside the Arm button, and the title, buttons and spacing are tighter.
- "Stay Disarmed with no timer" is now an infinity button just before Stop, on the same line.

## [0.05.36.70] - 2026-12-23

### Added
- The daily device email is now the Daily Report, laid out like the incident report but in blue. Each device links to its page in Home Assistant, and a button opens Overwatch. It is grouped by zone, with one line for each device; a device that is new in the list is marked, and the others say since when they have been in it.
- Daily Report: "Needs action" lists devices that joined but still need a Sync, and devices that a zone uses but Home Assistant removed or moved. They stay in it until that is done. Every other new device says that it was added automatically or that there is nothing to do.
- Daily Report: the zones that are not linked to a Home Assistant area, with how many devices each has.

### Changed
- Settings, Zones: the section is now "Daily Report and Device Changes" and says which devices are added automatically and which need a Sync. The editable text is for phones and other targets that cannot show the layout. A subject or text you changed is kept.

### Fixed
- Devices that joined or left a zone, and new zones, were never reported, in the email, the event log or the Home Assistant notification: the server did not read which Home Assistant area a zone is linked to. It starts from how things are at the update, so only changes after it are reported.

## [0.05.36.69] - 2026-12-23

After this update, restart Home Assistant once, then reload the dashboards.

### Fixed
- Alarm card in Home Assistant: on a device with a wrong clock, countdowns were wrong by as much, up to thousands of hours. The card now goes by Home Assistant's clock.

## [0.05.36.68] - 2026-12-23

### Added
- Incident report: "Also show the other cameras in the area", an option in the alarm editor that is off by default. The report then has one small picture from each other camera in the same zone group, taken when the alarm was triggered. Those cameras take no more pictures unless they detect something themselves.

## [0.05.36.67] - 2026-12-23

### Changed
- Incident reports always say who or what armed and disarmed the alarm: the person signed in to Home Assistant, the automation or script by name, the alarm's timer, a phone notification, the door that paused it, or the dashboard that was used. This also works when the alarm followed its zones or a group.
- Arming that is refused now shows a message, as disarming did.

### Fixed
- Incident reports did not say who disarmed an alarm on the Overwatch dashboard inside Home Assistant, by an automation, or zone by zone.

## [0.05.36.66] - 2026-12-23

After this update, restart Home Assistant once. Until then, alerts on an iPhone open with live video as before.

### Changed
- Phone alerts on an iPhone: opening one shows the picture that was taken for the alert at once, followed by a new live picture about every second. Before, it waited for live video, which takes Home Assistant and the phone several seconds to start. Smooth live video is in Overwatch, which opens when the notification is tapped.
- "Send test" says when Home Assistant still has to be restarted for this.

## [0.05.36.65] - 2026-12-23

### Fixed
- The HA Overwatch icon in Home Assistant had a black square behind the shield. It is redrawn with a clear background, sharper on high-resolution screens, and stored where Home Assistant 2026.3 and later looks for it. Restart Home Assistant once to see it under Devices & services; a browser can show the old one for a while.

## [0.05.36.64] - 2026-12-23

### Changed
- Settings, the Zone Editor, the Automation Editor, the Alarm Manager, floor settings and the log use the same font and text sizes as the wall panel, and dim grey text is lighter.
- Settings: each section has a clear header band. Settings and the Zone Editor are a little larger.

### Fixed
- Zone Editor: the Doors & Windows tab was cut off, and so was the zone search box of a door.

## [0.05.36.63] - 2026-12-23

### Changed
- Text on the wall panel is larger and uses one font in five sizes: the zone pop-up, the status overlay, the bar at the top, search and the camera grid.
- Zone pop-up: devices show their name from Home Assistant instead of their entity id. Hold the pointer over a name to see the id.
- Zone pop-up: each section header is centred in bold on its own lighter band, and buttons are at least 40 px high.
- Zone pop-up: sensors say Detected or Clear, and doors Open or Closed. Times read "4 min ago".

## [0.05.36.62] - 2026-12-23

### Added
- One light icon for a whole zone. In the Zone Editor, on a zone's Lights tab, choose "One light for the zone" and the light whose place it uses. The icon is lit when any light in the zone is on, also one that is not on the map, and one tap switches them all. Zones keep an icon for every light unless you choose this.

## [0.05.36.61] - 2026-12-23

### Added
- Light, siren and camera icons that touch at the current zoom become one icon with a count, in the middle of their zone. Zoom in and they split again. Doors never merge, and the Zone Editor always shows every icon.
- Tapping a merged light icon turns all its lights off if any is on, otherwise all on. A yellow outline means only some are on.
- Tapping a merged siren icon stops every siren in it. Starting several asks first.
- Tapping a merged camera icon lists its cameras to choose from.

### Fixed
- Map icons kept their old size while zooming until something in the house changed. They now keep the same size on screen.

## [0.05.36.60] - 2026-12-23

### Removed
- The original alarm setting: "Alarm Panel Entity", its invert option and its two labels, in Settings under Alarm. Overwatch has its own alarms now. Nothing changes in Home Assistant: the entity it pointed to, and automations that use it, stay as they are.

### Fixed
- A triggered zone that is armed could show in the disarmed colour, because the colour followed the original alarm entity instead of the zone.
- "Treat Smoke & CO as always armed" now gives disarmed zones the armed colour for smoke and CO, as it says.

## [0.05.36.59] - 2026-12-23

### Changed
- Incident report: the title and email subject are "Alarm Incident Report: <alarm>", and the wording is more formal throughout.
- Incident report: the summary starts with the zone, then what triggered the alarm, the time and the alarm status.
- Incident report: each line of the timeline says in which zone it happened and whether that zone was armed, with the devices below it. Zone names stand out everywhere. Detections are light red and what ended is light green, paler for disarmed zones; the words say the same for a print without colours.
- Incident report: motion sensors in disarmed zones add one picture a minute at most. People, animals and vehicles there are still followed.
- The camera that set off the alarm goes before the pictures dashboards ask for. When its picture fails it is asked for again, and when it is slow a second one is taken from the live video. The add-on log says how long each picture took.

### Fixed
- Incident report: the picture from the moment the alarm was triggered was only at the top, not in the timeline, so the first one there could be from much later. It is in both now.
- Incident report: a picture could stand below a line about another zone. One that was taken later has its own line, with its zone and time.

## [0.05.36.58] - 2026-12-22

### Fixed
- A group with zones on more than one floor is now separate on each floor, in the alarm editor and everywhere the Automation Editor lists floors, groups and zones. Before, ticking a zone on one floor also marked the group on the other.
- Automation Editor: ticking such a group under one floor also included its zones on the other floors, for lights, sirens, cameras, and arming or disarming. An automation saved before keeps doing what it did until you open it, correct the ticks and save it.

### Changed
- A group ticked under one floor stands for its zones on that floor, now and later. An alarm that already had the whole group keeps all its floors.

## [0.05.36.57] - 2026-12-22

After this update, restart Home Assistant once. Until then, cameras that give Home Assistant only small pictures keep giving small ones.

### Added
- Incident report: when a camera gives only a small picture, a sharp one from its live video is added.

### Changed
- Incident report: the timeline has one line for each event, with its exact time in one column: every door opened and closed, every detection and its end, every trigger and clear, also in disarmed zones. Only cameras in one area that detect the same thing at the same moment share a line. The wording is shorter.
- Incident report: pictures aim at the person. A door gets its picture a few seconds after it opens, unless someone is detected first, and the last picture of a detection is from just before it ended instead of after. The main picture is one with a person where there is one.
- Incident report: pictures are as wide as the page in the PDF, and as wide as the email.

### Fixed
- Incident report: a door or sensor inside a Home Assistant group was missing when something else in the group was already on. The report now follows each member of a group.
- Incident report: the end of a detection has the time the sensor reported, not the time it was noticed.

## [0.05.36.56] - 2026-12-22

### Fixed
- A test report without a link to the full report says why, in the email and beside the button: Home Assistant has not been restarted since the update, or has no address for use away from home. It also says so when the link only works at home. A report that is too big to email gives the real reason too, instead of always asking for a restart.

## [0.05.36.55] - 2026-12-22

After this update, restart Home Assistant once. Until then, links to reports are not available.

### Added
- Incident report: when it is too big to email, the email has a link to the full PDF instead. The link opens Home Assistant and needs a sign-in; nothing is public. The largest email (20 MB unless changed) and the address for links are settings in the alarm editor. A test report has such a link too, so you can try it.
- Incident report: how many minutes before the alarm to include from its other zones is a setting on each alarm. It is 1 minute unless changed (it was always 5), and 0 leaves out anything before the alarm.

### Changed
- Incident report: pictures are taken at the moments that matter: when a detection starts and ends, when something new is detected or a door opens, and once a minute while it goes on. A sensor that keeps going on and off gets fewer.
- Incident report: when a camera made the detection, only that camera takes the picture. For other sensors, the cameras of the zone do.
- Incident report: several cameras in one area (a zone group, or else a zone) that detect something shortly after each other are one entry in the timeline, with a picture from each.
- Incident report: the PDF has every picture, in a higher resolution. The email shows a selection and says how many there are in all.
- The limit of 20 pictures for each report is now 200, only there to protect the disk. All reports together take at most 2 GB; the oldest are deleted first.

## [0.05.36.54] - 2026-12-22

### Added
- Incident report: shows what the alarm's other zones detected, from 5 minutes before the alarm went off until it is over, with camera pictures from when it went off. Disarmed zones are marked, and are never given as the cause. To leave disarmed zones out, untick "Include this alarm's disarmed zones" in the alarm editor.
- Incident report: says when the alarm was only partly armed, and which zones were disarmed.
- If the PDF cannot be attached, the email says so.

### Changed
- Incident report: a shorter timeline. Each detection is one entry from start to end, with its pictures side by side and their times below, and with the alarm going off or clearing at the same moment.
- Dates and times in emails and notifications follow Home Assistant's language and country, instead of always being in US style.

### Fixed
- The PDF was never attached to the incident report: the add-on's version of Node lacks a text format the PDF library needs. Overwatch now provides it.

## [0.05.36.53] - 2026-12-22

### Added
- Incident report: more pictures while someone is still detected (after 10, 20, 30, 45 and 60 seconds, then every minute, up to 10) and one when they are no longer detected (unless one was only just taken), each beside its own line in the timeline. The timeline also says when a detection ended and when a door closed.

### Changed
- Incident report: a sensor that stops for 10 seconds or more and detects again is a new line in the timeline. It was 30 seconds.
- Incident report: says whether the alarm cleared because nothing was detected any more or because its zone was disarmed. The sentence about the alarm editor at the end of the email is gone.

### Fixed
- Incident report: sirens that were not due to sound, because of their "Only run" choice or their delay, were listed as "set to sound". They are now "not sounded", with the reason.

## [0.05.36.52] - 2026-12-22

### Fixed
- A siren set to silence when the alarm clears now always does. Before, it kept sounding until you disarmed the alarm if its "Only run" toggle, sensor or time no longer matched by then. Existing alarms are updated once, after the add-on starts.

## [0.05.36.51] - 2026-12-22

### Changed
- "Only run: When binary sensor is on", in the alarm editor and the Automation Editor, is now "When a toggle or sensor is on or off". It lists toggles first, then switches, then sensors, by name, and you choose on or off. Existing choices keep working.
- Notifications on an iPhone: live video now uses the camera's low-res stream, the one chosen in the Zone Editor or else the smaller stream of the same camera, instead of the full-size one. Home Assistant is asked to start it as the notification goes out. "Send test" says when a camera has no low-res video and will be slow.

## [0.05.36.50] - 2026-12-22

### Added
- The incident report is also attached to its email as a PDF, with the same timeline and pictures. Test reports have it too. If the PDF cannot be made or sent, the email still goes out without it.

## [0.05.36.49] - 2026-12-22

### Added
- Automation Editor: a Notify action has the same options as an alarm's instant alerts: several people at once, critical alert, camera picture (from the zone, or a camera you choose), buttons, and "Send test". An action made before keeps sending only its words until you change who it notifies or another of these options.

### Changed
- Message presets in the Automation Editor name the zone or person instead of showing an entity id.

### Fixed
- Automation Editor: a notification to a phone could not arrive, because the list offered names that Home Assistant has no action for, and one to a group was sent to "notify.notify" instead. Open and save such an automation once to correct it.

## [0.05.36.48] - 2026-12-22

### Added
- Instant alerts: an alarm can tell people the moment it goes off, with what was detected, where and when. In the alarm editor, open "Instant alerts" and choose who to notify. It is off until you choose someone.
  - A camera picture from the zone follows a moment later without a second sound, so the words never wait for a camera. On an iPhone, opening the notification shows the camera live.
  - Up to three buttons on the notification: disarm the zone, disarm the alarm for a while, disarm the alarm, silence sirens. The phone must be unlocked, buttons stop working after 30 minutes, and the notification then says what was done and by whom. An alarm that asks for a PIN gets no disarm buttons.
  - "Critical alert" makes a sound even when the phone is on silent.
  - "Send test" sends one straight away and shows whether each person got it.

## [0.05.36.47] - 2026-12-22

### Added
- Incident reports by email (#26). In the alarm editor, "Incident report by email" sends a report when that alarm has gone off: what set it off, a timeline of what was detected, camera pictures from those zones, sirens, who armed and disarmed it, and what is still open. It is off until you turn it on and choose who gets it. "Send a test report" sends one at once.
- One report covers alarms that go off together. It is sent just after the alarm is disarmed, or once it has been clear for two minutes. If the alarm is still going after 15 minutes, you get what there is so far and the full report at the end. An alarm disarmed during its entry delay sends nothing.
- The pictures are kept in Home Assistant's media folder for 30 days, which you can change. An email that cannot be sent is tried again for a day.

### Changed
- The daily device email uses Home Assistant's new way of sending email. The old one stops working in Home Assistant 2027.3. A setting that used it still works, and Settings now lists email addresses first.

## [0.05.36.46] - 2026-12-22

### Changed
- Groundwork for alarm reports and alerts, nothing to see yet: Overwatch can save camera pictures in Home Assistant's media folder, which it now has access to.

## [0.05.36.45] - 2026-12-22

### Fixed
- Camera grid: a camera in more than one zone no longer swaps places as its zones trigger and clear. It always takes its place from one zone: the zone that gives it the lowest Order number, otherwise the first zone that lists it.

## [0.05.36.44] - 2026-12-22

### Added
- Camera order (#109). Settings > Cameras > "Camera order on this device": detection time earliest first (the new default), latest first (the old order), by zone with the first detection first, or by zone with Camera order numbers first. Pinned cameras always come first.
- Zone Editor: a "Camera order" number for each zone and each zone group, and an "Order" number beside each camera in a zone. Lower is further left; numbers may repeat and have no limit; an empty one goes last. Floors follow the floor list order. The numbers are stored with the zones, so every dashboard uses them.

### Changed
- A camera's detection time is now when it started showing, so a zone that stays triggered no longer jumps its cameras around the grid.
- Grid tiles change places without being rebuilt, so live video keeps playing when the order changes.

## [0.05.36.43] - 2026-12-22

### Added
- Zone pop-up: a small column beside each sensor, door or window, light and siren shows when it was last on or detected: "now" while it is on, open or detecting, otherwise how long ago (for example 2m, 3h, 2d). Hover for the exact time. It updates every 30 seconds while the pop-up is open.

## [0.05.36.42] - 2026-12-22

### Changed
- Daily device email: unavailable devices are listed under each zone, sorted by type (door, motion, light and so on) and then name. The word "unavailable" is no longer repeated on every line; only a device missing from Home Assistant altogether says so.

## [0.05.36.41] - 2026-12-22

### Fixed
- Alarms and sensors in Home Assistant could show as unavailable for about 5 seconds every few minutes, so an automation that used one at that moment acted late or not at all. The server closed idle connections just as Home Assistant was about to use them again; it now keeps them open.

## [0.05.36.40] - 2026-12-22

### Added
- The Automation Editor's Arm/Disarm action can arm, disarm or toggle alarms, together with zones and groups if you like.
- More alarm states to start an automation or to check in a condition: Partial, Arming, Pending, Triggered on its own, and a detection while Disarmed. A condition can also ask for an alarm with every zone armed.

### Changed
- The alarm choices in the Automation Editor say exactly what they mean. "Armed" is now "Armed or Partial", "Triggered" is now "Triggered, or detection while Disarmed", and "Cleared" is now "Clear". Automations you already have work as before.

### Fixed
- Renaming an alarm now updates the automations made in the Automation Editor that use it.
- A new Arm/Disarm action could be saved without its Arm setting, so it did nothing.

## [0.05.36.39] - 2026-12-22

### Changed
- Disarming an alarm after it went off now stops its sirens at once, however it is disarmed: on a dashboard, in Home Assistant, by an automation, with a timer, or by disarming the zone that set it off. Before, a siren kept sounding for the "Silence after" time, and one set to "Do not silence automatically" did not stop at all. That option is now called "Only when the alarm is disarmed".
- A siren that another alarm uses keeps sounding while that alarm is still Triggered, and a siren that was already on before the alarm went off is left on.
- A siren under "While disarmed" or "Either way" is not started again by a detection that was already going on when you disarmed, only by a new one.

### Fixed
- Disarming a zone or using "disarm for" could take up to 5 seconds to end Triggered. It is now immediate.

## [0.05.36.38] - 2026-12-22

Restart Home Assistant once after this update.

### Fixed
- Automations that start when a zone is triggered, such as turning on lights, now start at once. They used to wait for a check every 5 seconds, so they were up to 5 seconds late, and a detection shorter than that could be missed. Nothing in the automations themselves needs changing.

## [0.05.36.37] - 2026-12-22

### Added
- A PIN for each person. An alarm with "Ask for a PIN" ticked in the alarm editor can only be disarmed on an Overwatch dashboard with one of the PINs added in Settings, Alarm tab. The same goes for its zones while the alarm is on, for "disarm for" and Stay Disarmed, and for another alarm that shares its zones. Arming, Stop, automations and Home Assistant itself never need a PIN. Settings lists whose PIN was used, when and on which device. Five wrong PINs in five minutes block that device for up to five minutes. Off unless you set it.

### Changed
- Turning off a group, or all zones, on a dashboard is now one request instead of one for each zone.

## [0.05.36.36] - 2026-12-22

### Added
- Pause when someone goes out, a section in the alarm editor. Choose the doors, the movement sensors inside and the minutes. When one of the doors opens within a minute of movement inside, the alarm is disarmed for that time and then arms again, with the usual countdown, Stop and Stay Disarmed. Going out again starts the time over. A door opened from outside does not pause the alarm, and neither does one that opens while it is Arming, Pending or Triggered. You can choose other alarms that prevent the pause while they are on. Off unless you set it.

## [0.05.36.35] - 2026-12-22

### Changed
- The alarm editor is tidier. Its settings are in sections that open when tapped (Zones, What sets it off, Delays, What happens when it goes off, Timer buttons, Description), each with a short summary, so an alarm can be read at a glance. The text is easier to read, and leaving with unsaved changes asks first.
- The Alarm Manager list shows each alarm's state in plain words with the same toggle as elsewhere, and names the zones that are not armed.
- Ticking a floor or group in an alarm now stores the floor or group, so zones added to it later are included; there is also "Everywhere". Alarms you already have keep the zones they list until you tick a floor or group. Before, the editor turned every choice into a fixed list of zones, for all alarms, each time one was saved.

### Fixed
- The Away alarm covers every zone, including new ones, and its zones can no longer be changed in the editor. If yours was missing zones, saving it once includes them.

## [0.05.36.34] - 2026-12-22

Restart Home Assistant once after this update, then refresh any open Home Assistant page.

### Added
- After an alarm has gone off and cleared, the Home Assistant alarm card keeps a "Last triggered" line with the time, what was detected and where. It goes away when the notice is dismissed on an Overwatch dashboard. Automations can read it from the alarm panel's new `last_triggered` attribute.

### Changed
- On the Home Assistant alarm card, Arm and Disarm are now large solid buttons with an icon, red for Arm and green for Disarm, and the plus buttons stand out from the card on dark themes too.

## [0.05.36.33] - 2026-12-22

### Added
- The zone pop-up on the floor plan lists every alarm the zone is in, each with its state and a toggle. Tapping an alarm's name or its clock opens the timer: the plus buttons, the countdown, Stop and Stay Disarmed.

### Changed
- In the zone pop-up the zone's own Arm and Disarm buttons are larger, with red for Armed and green for Disarmed as everywhere else, and the zone's state is shown beside its name. The pop-up is a little wider and stays inside the screen.

## [0.05.36.32] - 2026-12-22

Restart Home Assistant once after this update, then refresh any open Home Assistant page.

### Added
- The Home Assistant alarm card has a new setting, "Only disarm for a set time". It hides Disarm and "Stay Disarmed with no timer", so from that card an alarm can only be disarmed with the plus buttons and always arms again. Stop is also hidden while a Disarmed alarm is counting down to arm. The setting is for each card and off by default. It changes that card only: people can still disarm elsewhere in Home Assistant.

## [0.05.36.31] - 2026-12-22

Restart Home Assistant once after this update, then refresh any open Home Assistant page.

### Added
- Leaving delay, a setting on each alarm: after someone arms it, the alarm is Arming for that long and movement in its zones is ignored. An automation that arms it skips the delay. Zones that were already armed stay watched. Off unless you set it.
- Arming an alarm on a dashboard while a door or window is open, or a sensor is offline, lists them first with three choices: arm anyway, wait (up to two minutes, arming as soon as all is well) or cancel.
- The overlay, the Home Assistant alarm card and the alarm panels show Arming with its countdown, and which open doors are not being watched yet.

### Changed
- A door or window that is open when its zone is armed no longer sets the alarm off straight away. It is watched from when it closes. Movement still counts at once.

## [0.05.36.30] - 2026-12-22

Restart Home Assistant once after this update, then refresh any open Home Assistant page.

### Added
- Entry delay, a setting on each alarm: a trigger makes the alarm Pending, with a countdown in the status bar, the overlay and the Home Assistant alarm card, before it goes off. Disarming during the countdown cancels it. Zones can be marked instant, which skips the delay. Off unless you set it.
- "Stay Triggered", a setting on each alarm: how long it stays Triggered after the last detection. 0, the default, keeps it as it was: until the sensor clears.
- The status overlay shows when and why each alarm was last triggered, until you dismiss it. Alarms can be Pending or Triggered there too.
- The Home Assistant alarm panels show Pending, with the end time in `pending_ends_at`.

## [0.05.36.29] - 2026-12-22

### Fixed
- Saving an alarm was slow, because Overwatch sent Home Assistant every alarm's response automations each time. It now sends only the ones that changed (#99).
- Pressing Save on an alarm shows "Saving…" at once and then says whether it worked. If it fails, the editor stays open with your changes. Before, a failed save looked the same as a good one.
- If the alarm list could not be loaded, saving an alarm would have replaced all the others with the defaults. It now refuses to save.

## [0.05.36.28] - 2026-12-22

Restart Home Assistant once after this update, then refresh any open Home Assistant page.

### Changed
- On the Home Assistant alarm card, each alarm's name and status now stand out in a large coloured band with an icon: red for Armed, amber for Partial, green for Disarmed, grey for Fault. Triggered flashes. Arm and Disarm are larger and have their own row.

### Added
- A Triggered alarm on the card says why: what was detected and in which zone, such as "Person in Front Yard", with an icon, the device's name and the time it started. Several are listed with the most urgent first.
- The alarm panels in Home Assistant have the same detail in a `triggered_by` attribute, for automations and notifications.

## [0.05.36.27] - 2026-12-22

Restart Home Assistant once after this update, then refresh any open Home Assistant page.

### Added
- An alarm card for Home Assistant dashboards, for people who use Home Assistant rather than an Overwatch dashboard. It shows each alarm you choose as Armed, Partial, Disarmed or Triggered, with Arm and Disarm buttons, plus buttons that disarm for a time (or arm in a while), the running countdown, who started it, and Stop. To add it, edit a dashboard, choose Add card and search for "Overwatch alarms". The alarms, title and plus amounts are in the card's settings. There is nothing else to install.

## [0.05.36.26] - 2026-12-22

### Changed
- Tapping a zone's name in the status overlay no longer closes it. Neither does tapping an empty part: only the status bar, ✕ or Escape closes it.

## [0.05.36.25] - 2026-12-22

### Changed
- The alarm status and camera menus are now one. A single bar at the top of the page shows the alarm state, any running timer and how many cameras are on. It opens an overlay across the whole page, with alarms on one side and areas on the other. Each area lists its zones with their cameras. It uses more columns on a wide screen, one on a phone, and scrolls when needed.
- Areas start open; each device remembers the ones you fold away. Tapping a zone's name closes the overlay and highlights the zone on the map. Opening an area no longer highlights it on the map, which is covered.
- The camera button on an area, on a zone with more than one camera, or on "All zones" turns all of those cameras on or off.
- Settings has one "Hide the status bar" option for the joined bar, in place of one each for zones and cameras. "Hide Camera Status" no longer does anything.

### Added
- Tap an alarm's name in the overlay to see its zones, each with its state and a switch.

### Fixed
- Turning off one camera also stopped the other cameras in its zone from showing, or turned them off.
- Turning one camera on after turning all cameras off had no effect.

## [0.05.36.24] - 2026-12-22

Restart Home Assistant once after this update.

### Changed
- A Partial alarm now shows as "Armed custom bypass" on its Home Assistant alarm panel instead of "Armed away", so you can tell it from a fully armed one. Armed away now means every zone is armed. An automation that checks a panel for `armed_away` no longer matches a Partial alarm; add `armed_custom_bypass` if it should.
- A panel shows the result of arming or disarming after about a second instead of up to five.

### Fixed
- The dashboard's status bar did not count a separate alarm panel as armed while it was in Home Assistant's vacation or custom bypass mode.

## [0.05.36.23] - 2026-12-22

### Fixed
- A camera mapped to a low-res stream that Home Assistant does not have (for example a "low resolution channel" entity that is disabled in Home Assistant) or reports unavailable showed "Snapshot temporarily unavailable, backoff_404". The tile now uses the main camera instead until the low-res one is there.

## [0.05.36.22] - 2026-12-22

Restart Home Assistant once after this update to get the timer actions and details on the alarm panels.

### Added
- Alarm timers. The status dropdown now starts with a list of your alarms, each with its state, a switch and a clock button. The clock opens plus buttons: on an alarm that is on they disarm it for that long, and on a Disarmed alarm they arm it after that long. Each further press adds its amount. A running timer shows a countdown in the dropdown and the top bar.
- Stop ends a timer and puts the alarm back as it was. "Stay Disarmed with no timer" ends it and leaves the alarm Disarmed. A newer instruction, such as arming the alarm, also ends its timer.
- Timers run in the add-on, so they carry on when no dashboard is open and survive a restart of the add-on or Home Assistant. One that ran out during a restart is applied once Home Assistant is back.
- Each alarm's plus buttons can be set in the Alarm Manager under "Timer buttons".
- Home Assistant can use the timers through the actions `ha_overwatch.add_alarm_time`, `ha_overwatch.stop_alarm_timer` and `ha_overwatch.stay_disarmed`. Each alarm panel shows its timer in `timer`, `timer_ends_at` and `timer_started_by`.
- Each alarm panel lists the zones that set it off in `triggered_zones`.

## [0.05.36.21] - 2026-12-22

### Fixed
- Dashboards on the direct port using a whole CPU core on a large Home Assistant, which on a weaker PC left live video stalling. Every check of whether a zone device is unavailable (each device of each zone, on every redraw of the map, about every 0.7 s) listed all Home Assistant entities first, because the direct port never marked its states as loaded. A recording from a wall PC showed this taking most of its CPU. States are now marked loaded on the direct port, and the check no longer lists every entity.
- While a light is on, a siren sounds or a door is open, the map's pins were rebuilt on every screen frame (60 or more times a second). They now redraw about 10 times a second.

## [0.05.36.20] - 2026-12-22

Restart Home Assistant once after this update to get the new alarm panels.

### Added
- Every alarm is now also a Home Assistant alarm panel, `alarm_control_panel.overwatch_alarm_<name>`, for Home Assistant's own alarm card, automations and voice assistants. It shows Disarmed, Armed or Triggered, and arming or disarming it does the same as the alarm switch. Home Assistant has no Partial state, so a Partial alarm shows as armed, with `partial` and the names in `disarmed_zones` in its details. The alarm switches stay.

### Changed
- The status bar follows a separate alarm panel from another system as before, but ignores Overwatch's own panels unless you choose one in Settings.

## [0.05.36.19] - 2026-12-22

### Changed
- The "HA" time in the stream diagnostics now counts until Home Assistant sends the first bytes of a segment, not just its headers. Home Assistant can answer at once and send the video later, which the old figure hid.

## [0.05.36.18] - 2026-12-22

### Fixed
- Live tiles on cameras that send 2 s segments (often the low-res streams) jumping to live and stalling at only 10 s behind. The player's limits counted segments (2 to stay behind, 5 at most), so a 2 s stream had about 4 s of room and was pushed to live, past the downloaded video, at 10 s. Grid tiles now aim for 8 s behind and jump only past 30 s, whatever the segment length.

### Added
- Stream diagnostics split the wait before a segment starts into Home Assistant's part ("wait 2.0s, HA 1.8s"). The add-on sends that time with each segment. It tells a slow Home Assistant from a slow proxy or network.

## [0.05.36.17] - 2026-12-22

Restart Home Assistant once after this update, so that a Partial alarm can be armed again.

### Changed
- Alarms and zones now follow each other. Arming an alarm arms every zone in it, also one you disarmed by hand. Disarming an alarm disarms every zone in it, also zones it shares with other alarms. An alarm is Armed when all its zones are, Partial when some are not, and Disarmed when none is. Arming every zone one by one, or from an automation, turns the alarms on too.
- "Armed Full" and "Armed Partial" are now "Armed" and "Partial". The `sensor.overwatch_alarm_...` entities say `armed` and `partial` instead of `armed_full` and `armed_partial`: change any automation or card of your own that compares with the old words.
- A disarmed zone in a Partial alarm now runs that alarm's "triggered while disarmed" actions. Before, it ran nothing.
- The master switch in the status dropdown shows on while any zone is armed. A zone's colour follows the zone's own switch, no longer the master switch.
- The Automation Editor says Armed and Disarmed for alarms instead of Enabled and Disabled. Saved automations keep working.
- A new alarm starts Disarmed instead of Armed.

### Fixed
- An alarm that was Disarmed held back its zones in every other alarm, so arming a small alarm while a larger one was Disarmed watched nothing.
- Renaming an alarm keeps its armed or disarmed state.

## [0.05.36.16] - 2026-12-22

### Fixed
- Live tiles falling back to snapshots ("no_picture@fragment_loaded") after 0.05.36.15. Its reused connections to Home Assistant were capped at 32, and with several dashboards open each tile's playlist and segment requests queued behind each other. The cap is gone; connections are still reused.

### Added
- The add-on log notes (once a minute per camera) when Home Assistant takes more than 3 s to start sending a video segment, to tell a slow Home Assistant from a slow network.

## [0.05.36.15] - 2026-12-22

### Fixed
- Live tiles stuck on "buffering" with the diagnostics showing a buffer below zero. The catch-up added in 0.05.36.12 jumped to the live edge, past the video already downloaded, which cancelled the segment being loaded; on a link with little spare speed the tile then never caught up. It now catches up only within the downloaded video, skips a hole when there is video after it, and reloads from live only after 20 s with nothing arriving.
- Live video now reuses its connections to Home Assistant instead of opening a new one (and a new secure handshake) for every playlist and segment, which cuts the wait before each segment starts.

## [0.05.36.14] - 2026-12-22

### Fixed
- Live camera tiles buffering or staying on snapshots on dashboards opened on the direct port (8099), while the same cameras played smoothly in the Home Assistant side panel. The direct port has no live link to Home Assistant, so the dashboard asked the add-on for the state of every Home Assistant entity once a second and redrew zones, the status bar and the camera grid each time. On a large Home Assistant that is megabytes a second, held one of the browser's six connections and kept the add-on busy, leaving little for video. The dashboard now asks only for what changed since its last check and redraws only when something it shows changed.

## [0.05.36.13] - 2026-12-22

### Added
- Settings > Cameras > Display: "Show stream diagnostics on camera views" (per device). Each live view shows one line: connection type (h2 or http/1.1), picture size, average segment load time against segment length and the wait before the first byte, seconds buffered, dropped frames, distance from live and stalls so far. A tile that fell back to snapshots shows the reason. For finding out why one device buffers while another plays smoothly.
## [0.05.36.12] - 2026-12-22

### Fixed
- Live camera tiles buffering, falling far behind (up to 40 s) or staying on snapshots. A browser allows six connections to the add-on for everything on the page, and snapshot tiles asked for a new picture every 1 to 2 s even while the last one was still loading, and kept doing so while their own video was starting. Those requests crowded out the video. Snapshots now skip a tile whose video is playing or starting, and never stack a new request on one still loading.
- A live view that falls behind now catches up: more than 15 s behind the newest video twice in a row, or buffering for over 8 s, jumps back to live (plus hls.js's own limit of five segments).

### Added
- Settings > Cameras > Display: "Live tiles on this device" (All, or 1 to 8). Only that many tiles play video on this device; the rest show snapshots. For tablets that cannot keep up.
## [0.05.36.11] - 2026-12-22

### Changed
- The live / snapshot badge on camera views moved to the top right corner, away from the clock most cameras print top left (bottom right in full screen). The pinned-camera star sits just below it.
- Grid tiles show an HD or SD chip in that badge for the stream they play (SD = the mapped low-res camera), so the stream is visible with camera names hidden.
## [0.05.36.10] - 2026-12-21

### Fixed
- HA area sync no longer puts camera or hub detections in Doors & Windows because the device's name contains "gate", "door" or "window" (for example "Front Gate Person detected"). An entity HA gives a non-door class (motion, occupancy, sound ...) is never a door, and detection or alarm names are never matched as doors by name. Such entities now go to Sensors, including ones named "... detected" with no class. Press Sync on an affected zone to move entries already in the wrong list; ghosted ones stay ghosted.
## [0.05.36.09] - 2026-12-21

### Changed
- Every camera tile now says which stream it shows: "high res" (blue) or "low res" (grey) after the camera name. Before, only low-res tiles were marked.
## [0.05.36.08] - 2026-12-21

### Changed
- Camera names drop the stream suffix many integrations add, such as "High resolution channel" or "Low resolution channel", on tiles, the pop-up and the camera status bar. A tile showing a camera's low-res stream adds a small "low res" note after the name.
- Removed a console message written on every grid redraw for each low-res camera.
## [0.05.36.07] - 2026-12-21

### Fixed
- Zone Editor: typing in a box (for example a camera's Low res box) is no longer interrupted. Home Assistant registry updates, which come often while devices are being added and after Overwatch reloads its integration, redrew the whole editor and dropped focus from any box without an id. Those background redraws now wait until you stop typing or scrolling, and every redraw puts focus, the text typed so far and the caret back in the same box.
## [0.05.36.06] - 2026-12-21

### Fixed
- Zone Editor, Cameras: a low-res camera picked for a camera no longer vanishes a moment later. It was saved, but on a device with "Always use high resolution" on, the editor showed the camera actually in use (the high-res one), so the box went blank on the next redraw. The box now always shows the saved low-res camera and notes "(off here)" when this device ignores it. Saving it also no longer makes the dashboard reload all zones as if another browser had changed them.
## [0.05.36.05] - 2026-12-21

### Added
- Live camera video shows how far behind real time it is: the green dot on each live tile, pop-up and full screen now reads, for example, "5s". While the player waits for video (the short pauses) the dot turns amber and reads "buffering". The delay comes from the time stamps Home Assistant puts in the stream, so it covers camera to HA to screen, provided the tablet's clock is right.
## [0.05.36.04] - 2026-12-21

### Changed
- Camera grid: tiles now follow each camera's shape instead of all being the same size (#53). Cameras sit in rows, keep their order and keep their aspect ratio, so a portrait camera gets a narrow tile, a 180-degree camera a wide one, and there are no black bars inside tiles. The layout picks the row split that uses the screen best while keeping tiles fairly even. Each device learns its cameras' shapes from the first picture and remembers them. Settings > Cameras > Display has "Equal size camera tiles" to go back to the old equal grid on that device.
## [0.05.36.03] - 2026-12-21

### Added
- The daily device changes email now lists devices the zones use that are unavailable or missing in Home Assistant right now, with the zones that use them. It is also sent on days without changes while any such device is unavailable. New placeholders `{unavailable}` and `{unavailable_count}`; a body still on the old default gets the new section automatically.

## [0.05.36.02] - 2026-12-21

### Fixed
- Zone Editor with two floors shown side by side: choosing a floor in the editor's floor list now switches the editor to that floor's zones and selects the panel showing it, instead of doing nothing (#63).
- A door or window whose sensor or control is ghosted ("keep visible but ignore") no longer triggers its zones, on the dashboard or in Overwatch's HA entities. Such a zone used to flash while its pop-up showed nothing active (#66).
- The zone pop-up now says what is lighting the zone: "Triggered by" and the entity, or, in group flash mode, which zone in the group triggered (#66).
- Map: pressing and dragging over a zone now pans the map, in live view and in the Zone Editor, on one map or two floors side by side. A tap still opens the zone's pop-up or selects it; while editing points, a drag on a zone still moves it (#65).
- Zone Editor: a zone's device list (Sensors, Cameras ...) no longer jumps back to the top while you scroll it. Its scroll position is kept when the editor redraws, and while you are scrolling, sensor changes only update the state dots (#64).

## [0.05.36.01] - 2026-12-21

### Added
- Device changes report (#39). When Home Assistant devices join or leave a zone's area, Overwatch now records it on the server: devices that joined, devices that left, new zones made for new areas, and devices a zone still uses that HA removed or moved elsewhere (marked as needing a decision). New devices are still added automatically and removals are still a manual Sync.
- Each change appears in the event log under a new Devices filter.
- Settings > Zones has a Device changes section (admin only): an optional Home Assistant notification (off by default), a daily email through one of Home Assistant's notify services at a chosen time, sent only on days with changes, with an editable subject and body, a Send test email button, and the last 30 days of changes.

## [0.05.36.00] - 2026-12-21

Phase 2 (split by feature) is complete, so the middle of the version number moves on.

### Changed
- The add-on's app folder `ha-overwatch/dashboard/` is renamed to `ha-overwatch/overwatch/` (#10). The Dockerfile, smoke test and docs follow. Nothing changes on the Home Assistant host: the app is still installed to `/app`, and settings and zones stay in `/config/ha-overwatch/config/`.
- No source file is now much over 800 lines. `docs/ARCHITECTURE.md` describes the finished layout and the rules for splitting a feature.

## [0.05.35.73] - 2026-12-21

### Changed
- The Zone Editor (`modules/ow-zone-editor.js`, with one 1,300-line function) is split into `dashboard/features/zone-editor/`: `renderZonesEditor` now builds the editor from markup functions for the zone list and each right panel, then calls one wiring function per panel (#10). It looks and behaves the same: driving the editor through adding zones and a group, every device tab and every pin type, changing each control in turn, deleting, undoing and closing gave the same screens, the same saved data and the same requests as the previous version.

## [0.05.35.72] - 2026-12-21

### Fixed
- An unavailable door or window sensor, or door control such as a lock, now puts its zone into Fault, as an unavailable motion sensor already did (#28).
- The zone pop-up shows FAULT in orange for any unavailable sensor, door, light or siren, instead of an on/off button or a green CLOSED. Their buttons are disabled until the device is back (#28).
- Zones now fade out when they go dark however they were lit: a disarmed zone with an active sensor, and the other zones of a group in group flash mode, used to switch off at once instead of fading (#27). A zone lit only by a door now fades in the door's colour.

## [0.05.35.71] - 2026-12-21

### Changed
- The Settings panel (`modules/ow-settings.js`, one 990-line function) is split into `dashboard/features/settings/`: one function builds the panel, one per tab returns its markup, and the event wiring is in two functions, per device and admin only (#10). The floor config panel moves to `features/floors/` and the panel drag helper to `core/ow-draggable.js`. Settings looks and behaves the same: in both admin and paired-panel mode, every tab's markup and the stored values after changing each setting matched the previous version exactly.

## [0.05.35.70] - 2026-12-21

### Changed
- The camera wall (`cameras.js`, about 1,400 lines) is split into four parts in `dashboard/features/cameras/`, with a README (#10). The dashboard and camera page look and behave the same: page snapshots and computed styles matched the previous version exactly.

## [0.05.35.69] - 2026-12-21

### Changed
- The rest of `server.js` (about 3,200 lines) is split into nine parts in `dashboard/server-modules/core/`, each under 600 lines, with a README (#10). `server.js` keeps only start-up. The server behaves exactly as before: the same requests to the old and new server, standalone and with a test Home Assistant connection, gave the same answers and the same log.

## [0.05.35.68] - 2026-12-21

### Changed
- The camera corner badge is now a small green dot when live and a small camera icon when showing snapshots, instead of LIVE/SNAPSHOT text (#51).
- A camera falling back to snapshots no longer shows a pop-up. The reason goes to the event log once per camera and reason, under the Camera category, so it no longer repeats every couple of minutes (#52).

## [0.05.35.67] - 2026-12-21

### Fixed
- A camera whose video format the browser cannot play (for example H.265 on a PC without H.265 decoding) now falls back to snapshots straight away with `codec_unsupported_<codec>`, instead of a silent 20 to 30 second wait ending in `no_picture`. The player used to retry such errors quietly.

### Changed
- `no_picture` warnings now say how far loading got, for example `no_picture@playlist_loaded` or `no_picture@manifest_avc1.640033`, and a second fatal media error ends the attempt with its name.

## [0.05.35.66] - 2026-12-21

### Changed
- `style.css` (about 2,700 lines) is split by section into nine files in `dashboard/styles/`, loaded in the same order (#10). The dashboard and camera pages compute exactly the same styles as before.

## [0.05.35.65] - 2026-12-21

### Fixed
- On a dashboard opened on the add-on port (a wall tablet or office screen), only one camera went live and the rest stayed on snapshots that sometimes blanked. Each low-latency stream held a connection open while it waited for new video, and a browser allows only six connections to the add-on, so the streams starved each other and the snapshots. Grid tiles now use plain HLS (short requests, a few seconds more delay) and start one at a time, 1.5 seconds apart. The pop-up and full screen keep low latency.

## [0.05.35.64] - 2026-12-21

### Changed
- The server's `/ow/*` routes move out of `server.js` into nine route files by feature in `dashboard/server-modules/routes/` (#10). `server.js` drops from about 4,100 to 3,200 lines. Every route answers exactly as before: about 110 requests (as admin, as an unpaired device, reads and writes) gave identical answers from the old and new server.

## [0.05.35.63] - 2026-12-21

### Changed
- The Automation Editor opens straight away. It shows the list from last time (or "Loading automations…" the first time after the page loads) and refreshes from Home Assistant behind it, with a small "Refreshing from HA…" note. Opening an automation while it refreshes is safe: your edits are not redrawn. Decision D-034.
- The add-on now reads Home Assistant's automations file once and keeps it until HA changes it, instead of asking HA for every Overwatch automation one by one (HA re-read the whole file for each of those requests, which is what made opening slow). Adds the `yaml` package (2.9.1) to the add-on server.

### Fixed
- An automation whose condition checks for a state of "off" could show as OFF in the editor list. On and off now come from the automation's own entity in HA.
- If Home Assistant cannot be reached, the editor keeps the last list and says "Could not refresh from HA" instead of showing no automations.

## [0.05.35.62] - 2026-12-21

### Fixed
- Live video failed on every camera with `manifestParsingError_200`. Home Assistant always gzips its HLS playlists, and the add-on passed the compressed bytes on without saying they were compressed, so the browser could not read them. The add-on now forwards the encoding header (and the diagnostics page unpacks it).

### Added
- Every camera tile, the pop-up and full screen show a corner badge: green **● LIVE** while video plays, grey **SNAPSHOT** otherwise.

## [0.05.35.61] - 2026-12-21

### Changed
- The dashboard runtime `app.js` (about 4,600 lines) is split into ten files by feature: `dashboard/core/` (state, config, HA connection, start-up) and `dashboard/features/` (zones, alarms, search, status bar), each folder with a README (#10). The code is moved unchanged and loads in the same order; the dashboard and camera pages were checked against the old version.

## [0.05.35.60] - 2026-12-21

### Fixed
- Live video no longer gives up when Home Assistant is slow to start a camera's stream. The add-on used to forget a stream the first time HA answered "not found", which HA does while a stream is still starting, so the player could never recover. The wait for the first picture is now 20 seconds (was 12) for high-resolution cameras.

### Changed
- Live video now also plays on the camera grid. Settings > Display > "Camera view" sets Live or Snapshot for each device, and covers the grid, the pop-up and full screen. Grid tiles use the low-resolution camera where one is assigned, unless "Always use high resolution" is ticked. A tile that cannot stream shows snapshots and tries live again after two minutes. Choose Snapshot on old tablets. Decision D-033.

### Added
- Clearer live video errors: the warning now names the failing step and HTTP status (for example `manifestLoadError_404`), and the add-on log records each failed request to HA with a `[LIVE]` prefix.
- `/ow/camera-stream-check/<camera>`: a diagnostics page that starts the camera's stream from the add-on itself and shows each step's HTTP status, timing and the playlist text.

## [0.05.35.59] - 2026-12-21

### Changed
- The Automation Editor (`automations.js`, about 2,400 lines) is split into six files in `dashboard/features/automations/`, each under 750 lines, with a README (#10). It works exactly as before; the editor was checked screen by screen against the old version.

## [0.05.35.58] - 2026-12-21

### Added
- Live camera video is back. Tapping a camera opens live video in the pop-up and in full screen, streamed through Home Assistant (HLS) instead of the old MJPEG stream that overloaded camera systems. If a camera cannot stream, or no picture arrives within about 12 seconds, the view drops back to snapshots by itself. The mode button in the pop-up switches between Live and Snapshot. Grid tiles stay on snapshots so a wall tablet plays at most one video, and video stops while the screen is off or the full-screen view is open.
- Settings > Display: "Camera pop-up and full screen" chooses Live (default) or Snapshot for each device.
- Decision D-032 (live video is HLS through HA), which also records the most likely reason live video was dropped before.

### Changed
- The add-on image installs `hls.js` (pinned) next to `ws`. It is served at `/ow/vendor/hls.light.min.js` and loaded only by browsers without built-in HLS, the first time live video is opened.

### Fixed
- The camera mode toggle in Settings no longer forces Snapshot whichever button is pressed.

### Notes
- Live video needs Home Assistant's `stream` integration (part of `default_config`) and a camera that offers a video stream to HA. For UniFi Protect, the camera's RTSP stream must be enabled in Protect. Cameras that only offer snapshots keep working as before.
- Live video works in add-on mode only; a standalone server stays on snapshots.

## [0.05.35.57] - 2026-12-21

### Changed
- The Home Assistant integration (`ha_overwatch`) now lives as real Python files in `ha-overwatch/integration/` instead of as text inside `server.js` (#11). The add-on copies them into HA on start exactly as before, so nothing changes in HA. `server.js` is about 860 lines shorter.
- Decision D-031: the integration is kept as real files, outside the served app folder.

### Added
- `scripts/check-integration.sh`: compiles the integration's Python, parses its JSON files and checks the integration key placeholder. Runs in the smoke test and CI.

## [0.05.35.56] - 2026-12-21

### Fixed
- New HA floors and areas, and devices added to an area, now appear without restarting Overwatch. The add-on listens for HA registry changes, and open dashboards add new area devices to their linked zones automatically (#8).
- Moving or reshaping a zone no longer removes its sensors, cameras, lights or sirens. Shape edits now save only the zone's points, and undo only restores shapes (#9).
- Dragging zone points no longer sends a save on every mouse movement; saves are combined to about four a second and always land in order.
- Refreshing the HA registry no longer empties it for a moment, and a late reply to an older refresh can no longer be mistaken for entity states.
- Decisions D-029 (shape edits only change shape) and D-030 (HA changes apply without a restart).

## [0.05.35.55] - 2026-12-21

### Fixed
- The add-on no longer loses touch with Home Assistant until it is restarted (#5). The server's hand-written WebSocket client is replaced by the standard `ws` library with a heartbeat: it pings HA every 30 seconds, drops a connection that stops answering, and reconnects with backoff after any failure, including HA answering with an error while it restarts (the old client stopped retrying in that case). After every reconnect it resubscribes and reloads all states. A daily restart should no longer be needed.
- Alarm binary sensors and alarm effective-state sensors no longer record a change every poll (#6). Their attributes carried a timestamp that changed on every poll; it is removed, so HA records a change only when the alarm really changes.
- Overwatch switches keep their state across a Home Assistant restart (#7). HA restarting made the switches pass through unavailable, which the server and the dashboard treated as "on" and cascaded to every zone and camera. Only a real on/off flip cascades now, the switches stay available while the add-on restarts, and only a saved on or off is restored.
- When the add-on cannot be reached, the integration's sensors show as unavailable instead of falsely reporting "clear".

### Added
- `scripts/test-ha-connection.js`: tests the HA connection against a fake HA (502 on connect, missing heartbeat reply, HA closing the socket, rejected login, connection refused, hung handshake). Runs in the smoke test and CI.
- Decisions D-027 (maintained WebSocket library for the HA connection) and D-028 (only real switch flips cascade).

### Changed
- The add-on image now installs one npm package (`ws`, pinned) at build time, into `/opt/ha-overwatch/node_modules`, outside the served folder.
- The custom integration uses Home Assistant's shared HTTP session instead of opening a new one on every poll. Its version is now 1.14.9; restart Home Assistant after updating the add-on so it loads.

## [0.05.35.54] - 2026-12-21

Phase 1 security: server-side access control. Closes #2, #3 and #4.

### Added
- Device pairing. A tablet or browser that opens Overwatch on its own port (8099) now sees a pairing page until it is paired once. An admin creates a 6-digit code in Settings (Home Assistant tab, "Paired Devices"), valid for 10 minutes and one device. Paired devices are listed there and can be removed.
- Server-side access control (`dashboard/server-modules/auth.js`). Every request is checked on the server: admins come through Home Assistant's own login (the add-on panel), paired devices can view the dashboard, tap lights and door controls, show or hide zones and arm or disarm if allowed, and anything else gets nothing but the pairing page.
- The Home Assistant integration identifies itself to the add-on with a key the add-on writes when it installs the integration.
- Smoke test now checks that unpaired devices are refused, that pairing works, and that paired devices cannot change admin settings.

### Changed
- The arm/disarm IP allow-list is enforced by the server on every arm or disarm call, not only hidden in the browser. Only admins can read or change the list.
- Allow-list entries now match exactly. `192.168.1.1` no longer also matches 192.168.1.10 to .19. For a range use `192.168.1.0/24` or a partial address such as `192.168.1.`.
- The device's address is taken from the connection itself; a direct client can no longer claim another address with a forwarded header.
- The live Home Assistant connection used by the admin screen is only available through the add-on panel.

### Security
- Configuration files are no longer served as static files under `/config/`. The UI reads its settings through `/ow/ui-config`, which never returns the stored Home Assistant token, and zone files through `/ow/zone-files/`.
- Floor plan images and camera snapshots need a paired device.

### Upgrade notes
- Restart Home Assistant once after updating, so it loads the updated integration. Until then the old integration keeps working from the Home Assistant host.
- Pair each wall tablet once after updating: Settings in the add-on panel, Create pairing code, then enter it on the tablet.
- If a Home Assistant long-lived token was ever saved in Overwatch settings, revoke it in your HA profile and create a new one.

### Added (repository foundation, docs only)
- `CLAUDE.md` with the working rules, locked terminology and invariants every AI session follows.
- `docs/ARCHITECTURE.md`, `docs/DECISIONS.md`, `docs/ROADMAP.md` and `docs/REGRESSION.md`.
- CI on every pull request: syntax check of all JavaScript and a smoke test that starts the server and checks the main pages and API respond (`scripts/smoke-test.sh`).
- Pull request template.
- Decisions D-024 (general-purpose app, no personal data in the repo) and D-025 (LAN only).

### Removed (repository foundation)
- `ha-overwatch/docs/copilot/`. Its still-valid decisions moved into `docs/DECISIONS.md`.

## [0.05.35.53] - 2026-08-10

Last release before the changelog existed. Commits from 0.05.35.08 (2026-06-05) to 0.05.35.53 were titled with version numbers only, so their changes are not itemised here. Notable work in that period, from file headers and the July 2026 handover: alarm manager with effective state preview, managed alarm response automations, automation error monitor, multi-zone door pins, floors and multi-panel layouts, HA area sync, snapshot-based camera grid.

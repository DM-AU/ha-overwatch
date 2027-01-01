# Changelog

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

## 0.10.0
*2027-01-01*

### Added
- Lights and sirens of an alarm can be only for the zone where something is detected. "Which lights" and "Which sirens" on the action have three choices: only the ones you tick, only the zone where something is detected, or all of the alarm's zones. More zones join as something is detected in them. Once the alarm is triggered, the zones that joined stay on until it is over. When the alarm is not triggered, each zone ends by itself.
### Changed
- "Which lights" replaces the tick "Use affected alarm zones automatically", which always meant every zone in the alarm. Actions you already have keep doing what they did: ticked is now "All of the alarm's zones".

## 0.9.0
*2027-01-01*

### Added
- Actions for each kind of detection while an alarm is Armed. Under "Reacts to", "Armed, zone on" now has Trigger, Report and Actions. Use Trigger or Report, with or without Actions, or Actions by itself. With nothing pressed the alarm does nothing. For example, a door can trigger the alarm without turning on lights or sirens, and an animal can turn on a light without triggering the alarm.
- An action of an alarm is ticked for "Alarm triggered" or "Armed, not triggered", or both, where it had "Armed, zone on". So a siren that is ticked only for "Alarm triggered" never sounds for something that does not trigger the alarm.
### Changed
- Alarms you already have do the same as before: what is set to Trigger also has Actions, and "Armed, not triggered" is not ticked anywhere until you choose it.
- If something without Actions triggers the alarm, and then something with Actions is seen while it is still Triggered, the actions start then. They go on until the alarm is over.
- The zone pop-up also says when a person would run actions without triggering the alarm, or trigger it without actions.

## 0.8.0
*2027-01-01*

### Added
- How long a detection must last before an alarm counts it, for each alarm, in any whole second from 0. A kind of detection can have its own time. A detection that is too short does not trigger the alarm, sends no report and runs none of its actions; the History lists it under "Too short". "Seen again within" says how long a detection may be lost and still be the same one: 10 seconds unless you change it, and 0 switches it off. Nothing changes until you set a time. Doors, windows and sounds count at once unless you give them a time, and smoke and gas always do. The editor shows how many of the last detections in the alarm's zones would have counted.
- An action of an alarm can run in several situations: tick "Armed, zone on", "Disarmed, zone on" and "Zone off" on the action. So one light action can work whether the alarm is Armed or not, with a siren only when it is Armed.
- Lights of an alarm: "Keep forcing ON until then", as in the Automation Editor. If something else turns them off before the alarm does, they come back on within 20 seconds. Not ticked unless you choose it.
- Sirens of an alarm: "Sound again every" a number of seconds, for sirens that stop by themselves. They sound again until the alarm is disarmed, also when nothing is detected any more. Off unless you choose it. "Silence sirens" on a phone alert ends it too, until the alarm is triggered again. While the alarm is Disarmed a siren sounds once.
- "When this alarm is armed" in the alarm editor: what happens, step by step, and how long it takes until the alarm is triggered.
### Changed
- The alarm editor is a flow of seven sections with arrows: Details, Where, What, Actions, Alerts, Automatic arming, and Arming and disarming by hand. Each opens and closes and says in a line what is set; "Open all" opens every one. The same settings are still there. "Who gets reports" is now "For what is set to Report", under Alerts.
- Times in the alarm editor are set in whole seconds, with a minus and a plus, or typed.

## 0.7.0
*2027-01-01*

### Changed
- Alerts from alarms on an iPhone or iPad say that they come from Overwatch: the name "Overwatch" with a shield next to it, where the Home Assistant icon was. The name of the alarm is now the first line of the text, followed by what was seen and where. This also counts for the alerts about what an alarm reports. Android phones and notifications from your own automations stay as they were.

## 0.6.0
*2027-01-01*

### Changed
- Version numbers now have three parts that each say something. The first is for a major milestone, or a change that needs some setup done again. The middle one is for something new. The last one is for fixes and small tweaks. This version follows 0.05.37.61 and is the same app: only the number is new.

## 0.05.37.61
*2027-01-01*

### Changed
- The Home and Away alarms can be deleted, like any other alarm. A deleted one does not come back after a restart or an update, or when a dashboard that was still open saves an alarm. You can also delete every alarm. A new installation still starts with both. Before you delete one, check what uses it: its reports and alerts stop, its entities leave Home Assistant, and automations, dashboard cards and "Don't pause while one of these alarms is Armed" in other alarms no longer see it. Zones stay as they are.
### Fixed
- If the file with the alarms cannot be read, Overwatch keeps the alarms it last read, instead of going back to only Home and Away.

## 0.05.37.60
*2027-01-01*

### Changed
- The alarm editor says it under "Reacts to" when not everything that is set to Report is emailed, and where to change that. Since 0.05.37.50 an alarm emails only what needs checking, unless "Email about" under "Who gets reports" is "Everything that is set to Report". That also changed alarms that were set up before, which that version did not make clear. The line under "Who gets reports" and the History say it too.

## 0.05.37.59
*2026-12-31*

### Added
- Alarm card in Home Assistant: an option to hide the "Last triggered" notice ("Hide \"Last triggered\""). It shows, as before, until the option is ticked. An alarm that is Pending or Triggered now still shows that on the card.
### Changed
- Alarm card: the timer line starts at the left, in line with the buttons: "Arms again in", the time, then "set by" and who set it. The name stands in a colour of its own, always the same for the same name: Home Assistant indigo, people and others one of purple, teal, pink, brown or olive, never a colour that means something about alarms or zones (new table in the colour chart). On a narrow card "set by" goes to the next line.

## 0.05.37.58
*2026-12-31*

### Added
- History has a new part, "To check": alarms that were triggered, what needs checking, cameras that were offline and time that Overwatch did not run, the same as under "Look at these first" in the Alarm Summary. Tick what you have reviewed, one at a time or with "Tick all shown", and use "Undo" when that was a mistake. Everyone who can open the History shares the ticks and sees who reviewed what, and when.
- Choose what is shown by day, by zone and by kind, and also show what was reviewed or what is ordinary. Each has its pictures and the reason that it is there, and opens its report.
- In the Alarm Summary email, each line under "Look at these first" opens that one in the History after signing in to Home Assistant, and "Review these in HA Overwatch" opens the list.
### Changed
- The History opens on "To check" while something is left to review. It starts with the last two days, and lists at most 30 days.
- The History shows the time at home, the same as the emails, also on a device in another time zone.

## 0.05.37.57
*2026-12-31*

### Fixed
- The Alarm Summary listed detections from before 0.05.37.50 under "Look at these first" whatever they were, also sounds while Sound is unticked under "What needs checking". They now follow the same choices as new ones.
### Changed
- Everything under "Look at these first" has its own line with its own time, instead of "again at 1:11 pm, 1:20 pm and 1 more". A tap on a line goes to its place further down, in the PDF too. Some mail programs do not follow such links inside an email.
### Removed
- The table with how each alarm was when the Alarm Summary was sent, which said nothing about the day. When alarms were armed and disarmed is still in the day itself.

## 0.05.37.56
*2026-12-31*

### Added
- Home Assistant's update page now lists what changed. It shows every version between the one you have and the newest one. When you are up to date, it shows the 20 newest versions.

## 0.05.37.55
*2026-12-31*

### Changed
- The Alarm Summary shows what matters first. Its heading counts the alarms that were triggered, what needs checking and the ordinary visits, and "Look at these first" lists the first two with their times.
- The day is shown in blocks, the oldest first. Each alarm and everything to check has its own block with the reason and up to three pictures. The same again within three hours is one block with both times. The ordinary visits between them are folded into one block: a line for each zone with what was seen and when, and four small pictures.
- The PDF and the History have one line for each visit instead of one for every detection and every time a sensor cleared, with the pictures of that visit.

## 0.05.37.54
*2026-12-31*

### Changed
- Alarm reports and detection reports now start with why you got them: how much it matters (Alarm, Check or Ordinary) and the reason, what triggered the alarm or was reported, why that counts or why no alarm was triggered, how the alarms were, who was home, and how it ended.
- "What happened" replaces the long timeline in these emails: one block for each visit to a zone, with its start and end, how many detections it had and up to three pictures. A word on each block says what it had to do with the report, such as "Led up to it", "Triggered the alarm", "Another alarm" or "Triggered again". The lines that said "cleared" are gone.
- Colours in these reports now say how much something matters: red for an alarm, orange for something to check, grey for the rest.
- The PDF has the same blocks, and then every single detection with all its pictures. The History shows the same facts.
- The Alarm Summary follows in the next version.
### Fixed
- The large picture of an alarm report is now of what triggered the alarm, when a camera saw it. It could be of someone who came by later.

## 0.05.37.53
*2026-12-31*

### Changed
- The alarm editor is grouped by what happens (#196). Nothing is removed and saved alarms stay as they are.
  - "When something is detected" has three tabs: Armed, zone on; Disarmed, zone on; Zone off. Each shows what the alarm reacts to in that situation and what then happens. Armed: delays, "Alert phones at once", its actions and "Report email afterwards". The two Disarmed tabs: who gets reports, and that tab's actions.
  - "Arming and disarming" gathers "Arm when all its zones are turned on" (it was under Zones), "Arms and disarms by itself" (was Automatic level), the pause, the PIN and "Disarm for" (was Timer buttons, with what it does to the zones).
  - "In Home Assistant" shows the alarm's real Home Assistant name first, then the description.
  - Settings for the whole home are no longer buttons inside the alarm's sections: one box at the end opens the Reports page, Settings (Alarm: people and PINs) and the History.
  - Wording: alarms that are triggered together share one report (it said "go off").

## 0.05.37.52
*2026-12-31*

### Added
- Zone Editor: choose where a zone's lights, sirens or cameras show as one icon when zoomed out. With a zone selected, each kind with two or more icons in it has a dashed circle ("Lights, 2 together"). Drag it, with a mouse or a finger, to the place you want; tap it to put it back.
### Fixed
- Merged map icons jumped around while zooming out: a group could appear in one place, vanish, come back somewhere else, or split again further out. Zooming out now only joins icons and zooming in only splits them. A group stands on one of its own icons, the one in the middle of the others, so it is never where none of them is, such as in the middle of a driveway. It no longer moves aside for other icons.

## 0.05.37.51
*2026-12-31*

### Added
- Zone Editor on a phone, upright and sideways (D-116). It fills the screen and shows one page at a time: the list, or a zone or group with large buttons and fields. Drawing a zone or placing something leaves only a bar with the hint, Undo and Done below the floor plan. A door, light, siren or camera has its settings on half of the screen, with its icon in view on the other half.
- "Map" on a phone shows the whole floor plan: tap a zone or an icon to open it. The map moves by itself to what you edit, and is back where it was when you close the editor. With two floors side by side it shows the one you edit.
- Deleting a zone on a phone asks first.

Computers and tablets keep the window as it was.

## 0.05.37.50
*2026-12-31*

### Added
- What needs checking: Overwatch now decides for every detection whether someone has to look at it, and why. "Check" is a person, vehicle, door or window while everyone is out, at night (10 pm to 6 am) or in a zone that is on. The rest is ordinary. Smoke, gas and breaking glass always count. You can change the kinds, the reasons and the hours on the Reports page. The reports will show it from the next versions on.
### Changed
- Far fewer emails: when its alarm is not triggered, a detection is only emailed when it needs checking. This counts for every alarm. To get everything as before, choose "Everything that is set to Report" in the alarm, under "Reports when not triggered". Phone messages do not change, the rest is still in the Alarm Summary, and the History says "No email: nothing in it needs checking".

---
[All changes](https://github.com/DM-AU/ha-overwatch/blob/main/CHANGELOG.md)

# Changelog

## 0.7.0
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

## 0.05.37.49
*2026-12-31*

### Fixed
- A dashboard on an administrator's HA page could wait forever for Home Assistant after opening (#220). When the browser's sign-in and its first request arrived together, the add-on's connection proxy dropped both, so the dashboard never got its answer. The proxy now reads whole messages whatever way they arrive. It also masks its own sign-in to Home Assistant, as the WebSocket standard requires; a strict server refused it with "MASK must be set".

## 0.05.37.48
*2026-12-31*

### Added
- Alarm card in Home Assistant: options to hide the Armed button, either Disarmed button and the zone list, and to leave the "zones on" and "zones off" words off the buttons (#221). Everything shows, as before, until an option is ticked.
- What "Disarm for" does to an alarm's zones (#222). In the alarm editor, under Timer buttons: "Disarm and turn its zones off" (as before, the default) or "Disarm and leave its zones on". It counts for every timed disarm: the plus buttons on dashboards and on the card, phone alert buttons and the pause when someone goes out. A card can choose otherwise for itself ("Disarm for: zones"). When the time is up the alarm arms again as it was, a Partial alarm with the same zones. The card's choice needs one restart of Home Assistant; until then that card asks for it.

## 0.05.37.47
*2026-12-31*

### Added
- Zone Editor on a touch screen: hold a zone's point to remove it, which needed a right-click before, and tap the first point of a new zone to finish it. "Finish shape" does the same. The hint in the editor says what to do with a finger or with a mouse.
- The floor plan zooms with two fingers. That worked only with two floors side by side.
### Changed
- Zone Editor on a touch screen: a tap adds a point when the finger leaves the screen, so moving or zooming the map no longer adds points or loses the selected zone. A point can be grabbed from beside it, and the map can be moved while a zone is drawn.
- Undo in the Zone Editor also takes back a point or zone moved with a finger.
### Fixed
- Zone Editor: a point that another zone lies over can be moved and removed. On some computers a right-click on a point did nothing.
- Zone Editor on a phone: fields no longer run off the right side of the window, and the floor's settings fit on the screen and can be moved with a finger.

## 0.05.37.46
*2026-12-31*

### Fixed
- Pictures of detections could be gone after about a day, although they are kept for 30: when their folder was full, the oldest day was deleted whole. Now the PDFs of older days go first, which have the same pictures again, then older pictures are made smaller, and only then is a day deleted. The folder may also take more room, 1 to 5 GB, depending on the free space.
- The Alarm Summary took its pictures from the first hours of a busy day, so the rest of the day had none, and an email with more than 400 lines stopped before the evening. Now every event gets a picture before any gets a second one, and lines without a picture are left out first.
- A picture that was deleted says "Its picture is no longer kept". It said "No picture was received".

## 0.05.37.45
*2026-12-26*

### Changed
- Who gets emails about an alarm is now decided only in that alarm, by the email addresses ticked there (D-112). The Alarm Summary is one extra email about the whole home and never turns off another one. "Emails from each alarm" on the Reports page, with its "Summary only" choice, is gone.
- If you had chosen "Summary only", those alarms send their own emails again to everyone ticked in them. For only the summary, untick the email addresses in the alarm.
- The largest email and the address for links are set once, on the Reports page. They were in every alarm, although they count for all of them. How long reports are kept is set only in the History, under "What is kept".
### Fixed
- History: a detection that nobody is emailed about says that no email address is ticked in the alarm and that it is in the Alarm Summary. It said "Nothing was sent", or "Its report is sent when it is over" while it was going on.

## 0.05.37.44
*2026-12-26*

### Added
- An alarm can change its own level (D-111). Under "Automatic level" in the alarm editor you choose a level for four situations: everyone is out, someone is in the area, someone is home at night, and someone is home by day. It is Off for every alarm until you change it, and "Only report" lists what it would have done, and why, on the Reports page without changing anything.
- Someone is in the area when a door you chose opens just after movement inside, or when they just came home. Movement in the area alone never lowers the level. It goes back up after 15 minutes without movement there, or the time you set.
- A change you make by hand holds until everyone leaves, someone arrives, or night starts or ends. The status overlay says so, and says why an alarm is at its level.
- Guests: one switch for the whole home, for 3 hours, until 11 pm tonight or tomorrow, until a time you choose, or until you turn it off. While it is on, the rules go no higher than Disarmed with zones on, except for alarms you allow to be armed. It is in the status overlay and on the Home Assistant card once an alarm has automatic rules, and in Home Assistant as the switch "Guests" with the action `ha_overwatch.guests_until`. Restart Home Assistant once after this update to get them.
- Zone Editor: "Outside", a tick for a garden, driveway or other zone outside. An alarm with only such zones starts with the levels for outside. One that also has zones inside starts with the levels for inside.

---
[All changes](https://github.com/DM-AU/ha-overwatch/blob/main/CHANGELOG.md)

# Regression checklist

Run on the live system after each update. Always run the first three groups; run the others when the PR touches that area. The PR description says which items apply. Automated tests take over items as they are written.

## Alarms and zones

- [ ] Arming a small alarm while a larger one covering the same zones is Disarmed: the small one shows Armed, the larger stays Disarmed, and a trigger runs the small alarm's "while armed" actions
- [ ] Zone pop-up "Off for 15 min" turns the zone off, shows "On again in" on every dashboard and in the status overlay, and the zone turns on by itself when it ends; "Turn on now" does so at once, ∞ keeps it off, and turning the zone on by hand cancels the timer
- [ ] Two Armed alarms sharing a zone: disarming that zone makes both Partial; arming it again makes both Armed
- [ ] Two Armed alarms sharing zones: disarming one disarms its zones and leaves the other Partial
- [ ] Turning on a Partial alarm in HA arms its Disarmed zones (after HA has restarted once on this version)
- [ ] An automation that arms every zone, group and floor switch leaves every alarm Armed, except those with "Arm this alarm when all its zones are turned on" unticked
- [ ] With that unticked for an alarm with one zone: turning the zone on leaves the alarm Disarmed, a detection runs its "Disarmed, zone on" choices, and arming the alarm still works
- [ ] "Disarmed, zones on" on the alarm card and in the overlay: the alarm is Disarmed, its zones are on, and it stays so; a detection runs its "Disarmed, zone on" choices and does not trigger the alarm
- [ ] From there, an automation that turns on every zone switch arms the alarm, and so does pressing Armed
- [ ] Arming with only some zones off asks; "leave off" makes the alarm Partial. On the card, an alarm with more than six zones opens them in a pop-up
- [ ] "Pause when someone goes out": movement at a chosen sensor and then a chosen door within a minute pauses the alarm; a sensor group with only doors in it is not offered as movement
- [ ] Any alarm can be deleted, Home and Away too; its entities leave Home Assistant, and it is still gone after restarting the add-on and after saving another alarm on a tablet that was open all along
- [ ] A new device added to an HA area is included in alarms that select its parent, without a restart
- [ ] Moving a device into or out of a zone's HA area shows in the event log (Devices) and in Settings > Zones > Device changes; with an email service set, Send test email arrives
- [ ] Settings > Zones, Send test email: problems of the last day with alarms, automations and Overwatch are listed first, each once and true; without problems there is no list
- [ ] In the Automation Editor, an Arm/Disarm action with an alarm ticked arms that alarm and its zones; an automation made before opens, saves and runs unchanged
- [ ] Renaming an alarm updates its HA entities and generated automations, and leaves the owner's own automations untouched

## Triggers and cameras


- [ ] "Zone flash for doors and windows" is Always unless changed on that dashboard. On "When on": a door opening in a zone that is on flashes the zone and shows its cameras; in a zone that is off only the door shows open. Hinged, double, sliding and roller doors each look right open and closed, at the angle they were placed, and a small dot shows when zoomed far out

- [ ] Log panel > Doors: opening and closing a zone's door, and locking a lock from a dashboard, from HA and at the lock, each show once with the right time and who; a door that goes offline shows as a Fault, not closed

- [ ] A triggered zone shows in the armed colour when it is armed and in the disarmed colour when it is not, whatever the other zones and alarms are
- [ ] Zoomed out, lights, sirens and cameras that touch show as one icon with a count and split when zooming in; tapping merged lights switches them all, merged cameras give a list; every icon can still be picked in the Zone Editor
- [ ] Zoom out step by step over a part of the map with many icons: a merged icon never jumps elsewhere or splits again, and always stands on one of its own icons
- [ ] Zone Editor: select a zone with two or more lights, drag its dashed "Lights" circle elsewhere (also with a finger); zoomed out on a dashboard the merged light icon is there. Tapping the circle puts it back
- [ ] A zone set to "One light for the zone" shows one light icon, lit when any of its lights is on, and a tap switches all of them; "Every light" brings the others back
- [ ] The zone pop-up shows device names, not ids, with a centred header band for each section; its Arm, Disarm, light, siren, door and View buttons work; the status overlay fits on the tablet and a phone
- [ ] A lock is red when locked and green when unlocked: the padlock beside its door on the floor plan, the zone pop-up and Log panel > Doors
- [ ] An open door has the "Detection, zone on" colour on the floor plan, with its zone on and with it off
- [ ] Door opens: correct zone triggers, door colour shows, expected cameras appear
- [ ] A zone-triggered light automation turns its lights on within about a second of the sensor, every time
- [ ] A flashing zone's pop-up names what triggered it; a ghosted door sensor does not trigger its zone
- [ ] With its zone armed, opening a real gate or door sets off the alarm as a door; talking or barking at a camera named after that gate does not, and a person there is reported as a person
- [ ] In the alarm editor, "What it reacts to" has Sound on Nothing; on Report, talking near a camera in one of the alarm's zones sends a report and does not set the alarm off
- [ ] Cameras and zone clear after cooldown, on every zone
- [ ] An unavailable door or light shows as Fault, not as closed or off
- [ ] A disarmed zone with an active sensor, and group-flash zones, fade out when they clear
- [ ] Invalid helper entities do not raise zone or camera events
- [ ] Tapping a camera opens live video within a few seconds on each tablet; the Live/Snapshot button switches; a camera that cannot stream shows snapshots
- [ ] Full screen plays live video, and closing it returns the pop-up to live
- [ ] With Camera view set to Live, grid tiles play video; set to Snapshot, tiles go back to still images
- [ ] "Show stream diagnostics" adds a yellow line to each camera view, and turning it off removes it
- [ ] With six or more live tiles for 10 minutes, delays stay under about 15 s and buffering clears on its own; "Live tiles on this device" limits how many play
- [ ] Each camera view shows a green dot while video plays and a camera icon otherwise, top right; all of them add HD or SD, also with names hidden; a fallback shows no pop-up
- [ ] Live views show seconds behind real time next to the green dot (a few seconds is normal); a pause shows an amber dot and "buffering"
- [ ] Zone Editor: typing slowly in a camera's Low res box or a device search box for 30 s keeps focus and every character, also right after saving a zone
- [ ] Zone Editor, HA Area: the list is A to Z and typing narrows it; picking an area, or None, saves it; leaving the box without picking changes nothing
- [ ] Zone Editor: a camera's row names its integration, and a camera that two integrations have says "Same camera as" on both rows
- [ ] Zone Editor: a device with only a connection, battery or similar sensor is under "Device status" and says "Connected" or the like; a motion sensor stays under "Motion and other sensors"
- [ ] A zone with a "Connected" sensor that is on stays clear, and still lights up and shows its cameras on motion and on a door
- [ ] Zone Editor: a zone lists each device once. Its switch ignores the device and brings it back, and a door or motion sensor that is on still triggers the zone; a detection of a camera can be ignored by itself with its button
- [ ] Zone Editor: a light, siren, camera and door can each be placed on the map from the list; Remove on a door that two zones use leaves it in the other
- [ ] Zone Editor, a camera's row opened: a low-res camera picked for a camera stays chosen after the editor redraws, and grid tiles then use it (unless "Always use high resolution" is on for that device)
- [ ] Camera tiles show the camera name without "High/Low resolution channel"; each tile says "high res" or "low res" for the stream it plays
- [ ] Zone pop-up: a camera with a high and a low resolution channel in the zone is listed once, without the channel in its name; View opens it in HD
- [ ] Camera order: with Zone Editor Camera order numbers set, "By zone, Camera order numbers first" keeps a left zone's cameras left of a right zone's even when the right one detects first; pinned cameras stay first; a playing tile keeps playing when the order changes; a camera in two zones keeps its place while those zones trigger and clear
- [ ] Camera grid tiles match each camera's shape (portrait narrow, 180-degree wide) with no tile spilling off screen, beside the map and on the camera page; "Equal size camera tiles" brings back the equal grid
- [ ] Zone Editor, editing a zone's points: tapping another zone, empty map or a map icon never leaves the zone; Done Editing does
- [ ] Zone Editor on a phone, upright and sideways: the list, a zone, a device and a door's settings each fit the screen; Back returns to the zone; Map opens a tapped zone or icon; closing leaves the floor plan where it was
- [ ] Zone Editor on a phone: with a finger, draw a zone, move a point, add one by tapping outside the zone, and hold one to remove it; zooming with two fingers and moving the map add no points. With a mouse, a click adds a point and a right-click removes it

## Home Assistant sync

- [ ] Zone Editor: naming a zone like another zone (also with other spaces or capitals), or "Group X" when a group X exists, shows a warning and is not saved; leaving the box puts the old name back. Renaming a disarmed zone leaves its new switch off
- [ ] Toggling an alarm or zone in HA updates the panel within 2 s, and the reverse
- [ ] Each alarm has an alarm panel in Home Assistant; arming and disarming it changes the alarm, its switch and its zones, a Partial alarm shows "Armed custom bypass" and lists `disarmed_zones`, pressing Away on it arms every zone, and the dashboard's status bar is unaffected
- [ ] The status bar opens an overlay over the whole page, in map, split and camera view, and on a phone; only the bar, ✕ or Escape closes it, not a tap on a name or an empty part
- [ ] In the overlay, tapping an alarm's name lists its zones, and switching a zone there changes the alarm's state
- [ ] Turning off one camera in the overlay leaves the other cameras in its zone on; the camera button on an area switches all of its cameras
- [ ] A camera with a high and a low resolution channel in a zone has one tile, one row in the overlay and counts once in the status bar; its switch in the overlay stops both channels; pinning both keeps two tiles
- [ ] A camera in two zones, turned off under one zone in the overlay, says "Off here" there, is not shown when that zone triggers, and still shows when the other zone triggers
- [ ] Status overlay, clock button on an Armed alarm: a plus button disarms it, a second press adds time, and it arms again when the countdown ends
- [ ] The same on a Disarmed alarm arms it at the end; Stop puts either alarm back as it was; arming the alarm by hand ends its timer
- [ ] A timer keeps its end time through a restart of the add-on and of Home Assistant
- [ ] `ha_overwatch.add_alarm_time` on an alarm panel starts the same timer, and the panel shows `timer_ends_at`
- [ ] An alarm with no entry delay triggers at once and clears with its sensor, as before
- [ ] With an entry delay the alarm counts down as Pending, disarming cancels it, and otherwise it goes off and runs its actions; an instant zone goes off at once
- [ ] With a siren sounding for a Triggered alarm, disarming stops it within a second or two: the alarm, its zone, "disarm for", and the panel in Home Assistant
- [ ] An action set to run only while a toggle is off runs with the toggle off and not with it on, from an alarm and from an automation
- [ ] A siren set to silence when the alarm clears still stops by itself after its set time, also when its "Only run" toggle changed while it was sounding
- [ ] In the alarm editor, "Send a test report" arrives as an email with a camera picture and a PDF that opens
- [ ] With the incident report on, setting the alarm off and disarming it sends one email that says what triggered it, why that counts, who was home, and what happened in blocks with pictures; disarming during the entry delay sends none
- [ ] History (sidebar, inside Home Assistant): a triggered alarm is listed at once, and after disarming it has its pictures, who disarmed it and who got the report; "Open the PDF" opens, also in the phone app
- [ ] History: a detection that only alarms without an email address report says "No email: none is ticked in the alarm. It is in the Alarm Summary", also while it goes on
- [ ] History: "Send again" on an old report sends it again; a paired tablet has no History button
- [ ] History, "To check": the same as under "Look at these first" in the last Alarm Summary; a tick takes one out of the list and shows your name with "Reviewed ones too"; "Tick all shown" ticks only what the filters show, and "Undo" brings it back
- [ ] A line under "Look at these first" in the Alarm Summary email opens that one in the History, signed in and also after having to sign in, on a computer and in a phone's browser
- [ ] While one alarm with a report stays triggered, another that goes off and clears more than two minutes later still sends its own report about two minutes after it cleared
- [ ] With a door left open in a Disarmed zone whose sensors are in a Home Assistant group, an alarm in another zone still sends its report
- [ ] In that report, a siren outside its "Only run" hours is "not sounded", and staying in front of a camera for over a minute adds a picture a minute and one from just before you left
- [ ] In the PDF of that report, every door and every detection has its own line with the times Home Assistant's history gives for its start and end, also for sensors in a group and in disarmed zones, and the pictures are as wide as the page
- [ ] In that report, the line of the detection that triggered the alarm has a picture from within a second or two; the add-on log has a "Report picture from" line for each picture with its delays
- [ ] "Send a test report" arrives with a PDF that opens; with one of the alarm's zones disarmed, a real report names it and shows what it detected as disarmed
- [ ] A report says who disarmed the alarm, once by a button on the dashboard inside Home Assistant and once by an automation
- [ ] With "Also show the other cameras in the area" on, a real report has one small picture from each other camera in the zone group, below "alarm triggered", and with it off it has none
- [ ] The link in a test report opens Home Assistant on a phone away from home, asks for a sign-in if needed, and downloads the PDF
- [ ] Several cameras of one area that detect the same person are one block in the email, with up to three pictures, and have all their pictures in the PDF
- [ ] Settings > Alarm > Reports > Daily Report: "Send a test" arrives in the blue layout, a device name opens that device in Home Assistant, and zones without a Home Assistant area are listed
- [ ] "Stay Triggered" keeps the alarm Triggered for that long after the last detection
- [ ] With a leaving delay, arming by hand shows Arming with a countdown and ignores movement until it ends; an automation arms at once
- [ ] Arming an alarm on a dashboard with a door open lists it: Cancel leaves the alarm Disarmed, Wait arms when the door closes, Arm anyway arms and watches the door once it has closed
- [ ] With a pause set, moving inside and then opening the door disarms the alarm with a countdown and it arms again; opening the door from outside does not
- [ ] With "Ask for a PIN" on and a person added, disarming that alarm, one of its zones, its group or all zones on a dashboard asks once; Cancel puts the switch back; a wrong PIN says so; Settings lists whose PIN was used
- [ ] With someone chosen under "Instant alerts", "Send test" reaches the phone; when the alarm goes off the words arrive at once and a camera picture follows without a second sound; tapping it opens Overwatch
- [ ] An alarm's alert on an iPhone comes from "Overwatch" with a shield, and the alarm's name is the first line of the text; a critical one still sounds with the phone on silent. An alert on an Android phone still has the alarm's name as its title
- [ ] Opening an alert on an iPhone (press and hold it) shows its picture within about a second, then live pictures that change about every second
- [ ] In the Automation Editor, a Notify action to a phone arrives with a picture and the chosen buttons; one made before opens, shows who it notifies, and still sends its words
- [ ] Opening a notification on an iPhone shows moving video from the low-res camera within a few seconds
- [ ] The notification's buttons disarm the zone, disarm the alarm for the set time and silence the sirens, and the notification then says so; after arming again, the old notification's button changes nothing
- [ ] An alarm without "Ask for a PIN" disarms on a dashboard as before, and Home Assistant and automations disarm any alarm without a PIN
- [ ] In the alarm editor each section opens and its summary matches; a saved alarm shows the same settings when opened again; Back asks before losing changes
- [ ] Alarm editor: each of the three tabs under "When something is detected" shows only its own column and its own sections; a choice made in one tab is still there after switching; the whole-home box opens the Reports page, Settings on Alarm, and the History
- [ ] An alarm with a group ticked includes a zone added to that group later
- [ ] With a group on two floors, ticking a zone or the group on one floor leaves the other floor's row as it was, in the alarm editor and in an automation's triggers, lights and Arm/Disarm
- [ ] The zone pop-up arms and disarms its zone, and lists the alarms the zone is in; their toggles and timers work there, and a view-only device cannot change them
- [ ] The zone pop-up shows "now" beside a sensor, open door or light that is on, and a time such as 5m beside the rest; a Fault row shows no time
- [ ] The overlay shows when and why an alarm was last triggered, until dismissed
- [ ] Saving an alarm shows "Saving…", then "Alarm saved"; an alarm with response actions updates them in Home Assistant, and removing the actions removes their automations
- [ ] With the alarm editor open on two dashboards, saving one alarm keeps changes made to another alarm on the other dashboard; changing the same alarm on both asks before replacing
- [ ] "Overwatch alarms" is offered under Add card in Home Assistant; for a user who is not an administrator it arms, disarms, adds time, counts down and stops, and it shows Fault while the add-on is stopped
- [ ] The card's hide options each leave out only their own part (Armed, either Disarmed, the zone list, the zones words); with none ticked the card looks as before
- [ ] "Disarm for" with "leave its zones on" chosen in the alarm (or on the card): the alarm is Disarmed, its zones stay on and it does not arm itself; when the time is up or Stop is pressed it is Armed again
- [ ] With "Only disarm for a set time" on, that card has no Disarm or Stay Disarmed, the plus buttons still disarm (also while Triggered), and Stop arms the alarm again
- [ ] When an armed zone is triggered, that card flashes Triggered and names what was detected, the zone, the device and the time; afterwards it keeps a "Last triggered" line until it is ticked there or dismissed on a dashboard
- [ ] Ticking "Last triggered" on that card fades it out, clears it on every other card and Overwatch dashboard, and it comes back at the next trigger; before Home Assistant is restarted after the update that added it, it asks for the restart
- [ ] With "Hide Last triggered" ticked, that card shows no "Last triggered" notice, but still shows an alarm that is Pending or Triggered now
- [ ] On the card the timer line starts at the left, "set by" follows the time, and the same name always has the same colour; on a phone it fits
- [ ] On that card the plus buttons, the infinity button (stay Disarmed with no timer) and Stop are on one line, also on a phone
- [ ] An alarm with Animal set to Report: an animal notifies the chosen phones once, with a picture, in an Armed and in a Disarmed zone; the alarm does not show as Triggered and no siren sounds; the email comes once nothing has been seen for the chosen minutes
- [ ] With an alarm Disarmed and one of its zones Armed by hand, a person there is reported when Person is Trigger under "Armed, zone on" and Report under "Disarmed, zone on"; the alarm is not triggered. With that zone off and Report not chosen under "Zone off", nothing is sent
- [ ] That email, and "Send a test report" there, has a PDF attached that opens and shows the detections with their pictures; its name has the time and the alarm, and the subject names the alarm
- [ ] With one alarm that covers the whole home, an animal in one place and a person in another, not next to it, give two reports; someone who walks from one zone to the next still gives one
- [ ] A detection report starts with its severity ("Check: ..."), says why it counts and why no alarm was triggered, shows the right status for each alarm, and has one block for each visit instead of a line for every detection
- [ ] In the PDF of a real detection report the times run on from top to bottom, and the other cameras in the area have a picture when the detection starts; a door left open adds no pictures
- [ ] A walk through zones of two alarms gives one email with the path and a picture of each stop; each phone is told at once, about its own alarms only
- [ ] An alarm set off by someone who first crossed a Disarmed zone still goes off and alerts at once, and its report shows that zone as "Led up to it"
- [ ] Go out through a door that is reported and pauses another alarm: the report shows that alarm "disarmed for ... minutes, because ... opened", and what the zone next to the door detected just before
- [ ] Settings > Alarm > Reports: turn on the Alarm Summary, choose who gets it, "Send one now": the email has what the alarms reported since yesterday and when they were armed and disarmed
- [ ] In a report and in the Alarm Summary, email and PDF, Armed is red, Disarmed green and Partial orange
- [ ] With "Send a link that opens without signing in" ticked, a report that is too big has a link that opens on a phone that is not signed in, and not any more once it is unticked
- [ ] Every report email says "Why you got this", and it is right: at its daily time, after "Send one now", after "Send again" in the History, and for a detection
- [ ] A person by day in a zone that is off, with someone home, gives no email and the History says "nothing in it needs checking, and the alarm emails only what does"; the same at night, with everyone out or with the zone on is emailed. With "Everything" chosen in the alarm, all are emailed
- [ ] Alarm editor: with an email address ticked and "Only what needs checking", "Reacts to" says that not everything is emailed; with "Everything that is set to Report" that line is gone
- [ ] The Alarm Summary has pictures from the whole day, and detections of some days ago still have theirs in the History
- [ ] The Alarm Summary starts with "Look at these first", each on its own line that opens in the History (in the PDF: that leads to its line); nothing is there whose kind is unticked under "What needs checking"; ordinary visits are folded by zone, and the PDF has a line with pictures for each visit
- [ ] With the Alarm Summary on, a detection is still emailed to everyone ticked in its alarm, and is in the next summary too; without a tick there is no email, and it is in the summary
- [ ] With the Alarm Summary on, an alarm that is triggered still sends its report to everyone ticked in that alarm
- [ ] "Joining detections" asks nothing more about stairs between two floors that are already joined
- [ ] "Joining detections" shows the right neighbours for a few zones, and unticking one stays after a refresh
- [ ] After Home Assistant restarts, the add-on log says "HA connection ready" within a few seconds of Home Assistant answering again
- [ ] In that alarm a person or door set to Alarm still sets it off
- [ ] Reports limited to night, a toggle or people home or away are only sent while that is so
- [ ] Binary sensors change only on real state changes
- [ ] Restarting HA (not the add-on) reconnects within 60 s with entities current and switches in their previous state
- [ ] A device put in a zone's Home Assistant area does not join the zone: within about half a minute the sidebar shows a number, and "Devices to sort out" and the Zone Editor list it with Add and Ghost; the zone, its group (also when closed) and its floor in the Zone Editor show how many
- [ ] Add puts real doors, windows and gates in Doors & Windows, and camera or hub detections ("... detected") in Sensors; an added door triggers its zone, a waiting or ghosted one does not
- [ ] A device added by hand from another area, or with none, stays in its zone and is not listed
- [ ] A device moved to another area in Home Assistant is offered to move to that zone or stay; after either it is not asked about again
- [ ] Choosing another HA area for a zone asks whether to remove the old area's devices, and Cancel keeps them
- [ ] The Automation Editor opens at once and lists every Overwatch automation A to Z with the right ON or OFF; after saving one, the list shows the change; your own HA automations are not listed or changed
- [ ] Automation Editor: ON/OFF turns the automation off and on in Home Assistant (check it in HA); one turned off in HA shows OFF
- [ ] Automation Editor: an automation whose light does not answer names that light, why and what to check; one stopped by a condition shows no warning and says which condition
- [ ] Automation Editor on a phone: nothing runs off the right edge, in the list or in an open automation
- [ ] With a group ticked in a light automation, a zone added to that group is in the automation in Home Assistant within a minute, without opening the editor, and shows ticked in the editor
- [ ] An automation edited in Home Assistant itself is marked in the Automation Editor's list and keeps its edits when a zone is added and when it is turned OFF and ON
- [ ] An automation that arms when everyone is away runs when the last person leaves, also while someone is at another place that Home Assistant knows
- [ ] An action set with a light, used by an alarm and an automation: the light comes on from either, stays on while one of them still lasts, and goes off the set's time after the last
- [ ] Changing an action set changes both; deleting it with a copy leaves both working, and with "Remove" takes only its actions out of both
- [ ] A light with "Only run" on a toggle and "Also turn off when Only run ends" ticked: turn the toggle off while something is still detected and the light goes off at once; the same light without the tick stays on until the zone has cleared
- [ ] An alarm light set to run only while a toggle is on: triggered with the toggle on, then toggle off, the light goes off when the alarm clears; triggered with the toggle off, a light turned on by hand stays on
- [ ] A light set to run only at night, or while a toggle is on, that is on when that ends goes off once its zone has stayed clear for the set time, also after new movement

## Security and access

- [ ] Arm or disarm from a device not on the allow-list is refused by the server
- [ ] Port 8099 without pairing cannot change config, call services or read tokens
- [ ] An unpaired browser on port 8099 shows the pairing page; a code from Settings pairs it and the dashboard loads
- [ ] Removing a paired device in Settings sends it back to the pairing page within a minute
- [ ] A paired tablet can tap lights and door controls, and hide or show a zone
- [ ] HA Overwatch entities in Home Assistant keep updating after the add-on update and after an HA restart
- [ ] An alarm's history in Home Assistant shows no short "unavailable" gaps over an hour (the add-on running, HA not restarted)

## Panel

- [ ] Clean refresh: sidebar closed, correct floor shown, layout right on the wall tablet
- [ ] Editing a zone: other zones not clickable, no linked entities removed when aligning
- [ ] With two floors shown, the Zone Editor floor list switches between both floors' zones
- [ ] A merged camera is one row, one tile and one camera in a report; with its first source offline it shows the other's picture; "Separate again" brings both rows back
- [ ] A long device list in the Zone Editor stays where it was scrolled for a minute while sensors change, with nothing tapped and after tapping a device, and its states still change
- [ ] Dragging over a zone pans the map (live and editor, one or two floors); a tap opens or selects it; Edit Zone drag still moves the zone
- [ ] Saved settings persist after an add-on restart
- [ ] A dashboard on port 8099 plays its live camera tiles as smoothly as the Home Assistant side panel, and zones still light when a door opens
- [ ] With stream diagnostics on, "buf" stays above zero on live tiles; a tile that buffers recovers on its own
- [ ] Alarm editor, "What it reacts to": an alarm made before 0.05.37.27 shows its old choices, and works as before without being saved again
- [ ] An alarm with a light under "Disarmed, zone on" and another under "Zone off", with Person set to Actions in both: with the alarm Disarmed, a person turns on the first when the zone is on and the second when it is off, and each goes out as set. Restarting the add-on turns neither off
- [ ] Zone pop-up: On and Off change the zone, "If a person walks in now" says what each alarm would do and changes with the zone and the alarms, and Arm or Disarm beside an alarm works. A siren there says Silent or Sounding, and its button Sound or Silence
- [ ] No screen, phone notification or report says that a zone is Armed or Disarmed, or that an alarm "goes off"
- [ ] Automatic level, Only report: the Reports page lists what would have been done at sunset, on leaving and on coming home, and the alarm did not change
- [ ] Automatic level, On, for an alarm outside: Armed at night; going out through a chosen door turns it to Disarmed with zones off, and it is Armed again after the set time without movement; a change by hand stays until sunrise
- [ ] Guests: on from the overlay, the alarm card and Home Assistant shows the same end everywhere; an alarm that may not be armed then stays Disarmed when everyone leaves

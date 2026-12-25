# Definitions

What each word means in HA Overwatch: in the app, its messages and its documentation. The owner approved these on 2026-12-25 (D-099).

- Only alarms are Armed or Disarmed. Zones are On or Off.
- An alarm is **triggered**. It is never "set off" and never "goes off", because that reads like switching it off.
- Do not use enabled, disabled, active or inactive for alarms, zones or devices.

## Alarms

| Word | Meaning | Replaces |
|------|---------|----------|
| **Alarm** | A set of zones you arm and disarm together, with its own settings. |  |
| **Armed** | All its zones are on. A detection can trigger it. |  |
| **Partial** | Armed, but at least one of its zones is off. |  |
| **Disarmed** | A detection doesn't trigger the alarm. It can still send a report, run the alarm's actions for Disarmed, and start automations. |  |
| **Arming** | Time to leave before it is Armed. |  |
| **Pending** | Something was detected. Time to disarm before it is Triggered. |  |
| **Triggered** | A detection in a zone that is on has triggered an Armed alarm. Its alerts and actions run. | Goes off, set off |

## Zones

| Word | Meaning | Replaces |
|------|---------|----------|
| **Zone** | An area on the floor plan, with its devices. |  |
| **On** | A detection here triggers its alarms that are Armed. | Armed |
| **Off** | A detection here doesn't trigger an alarm. It can still send a report, run an alarm's actions for Zone off, and start automations. | Disarmed, not armed |
| **Detecting** | A device in the zone is seeing or hearing something now. | Triggered |
| **Clear** | Nothing is detected now. | Cleared |
| **Fault** | A device can't be reached, so the zone may miss something. |  |

## What happens

| Word | Meaning | Replaces |
|------|---------|----------|
| **Detection** | One device noticing a person, animal, vehicle, motion, open door or sound. | Trigger, event |
| **Trigger** | The choice that lets a detection trigger the alarm. | Alarm (the red button) |
| **Report** | A message with pictures of what was detected, by email or phone. | Incident report |
| **Nothing** | This alarm does nothing with the detection. Automations still can. |  |
| **Actions** | What an alarm does itself, such as turning on lights. It has a list for each of: Triggered, Disarmed, Zone off. | Response |
| **Automation** | A rule made in the Automation Editor. It can start from any detection, Armed or not. |  |
| **Alert** | A phone notification sent the moment an alarm is triggered. | Instant alert |
| **Acknowledge** | Hide the last triggered notice until the next one. |  |

## What a detection does

Each alarm decides for itself, by its own state and that of the zone.

| | Alarm Armed, zone on | Alarm Disarmed, zone on | Zone off |
|---|---|---|---|
| **Choices for each kind of detection** | Trigger, Report or Nothing | Report, Actions, both or neither | Report, Actions, both or neither |
| **Automations** | Can start | Can start | Can start |

Arming an alarm turns all its zones on, and disarming it turns them all off, also zones it shares with other alarms (D-038). A single zone can be turned on or off by itself. An alarm is also Armed when all its zones have been turned on, unless that is unticked for the alarm (D-102); then its zones can be on while it is Disarmed.

## Devices

### Sensors and doors

| Word | Meaning | Replaces |
|------|---------|----------|
| **Detecting** | A sensor sees or hears something now: person, animal, vehicle, motion, smoke, gas or sound. | Detected, triggered, active |
| **Clear** | The sensor sees and hears nothing now. | Inactive |
| **Open, Closed** | Doors, windows, gates and garage doors. | Triggered, active |
| **Locked, Unlocked** | Locks. |  |

### Sirens, lights and switches

| Word | Meaning | Replaces |
|------|---------|----------|
| **Sounding** | The siren is making noise. The button for it says Sound. | On |
| **Silent** | The siren is quiet. The button for it says Silence. | Off |
| **On, Off** | Lights and switches. |  |

### Cameras

| Word | Meaning | Replaces |
|------|---------|----------|
| **Live** | Moving video. |  |
| **Snapshot** | A still picture that is refreshed. |  |

### Any device

| Word | Meaning | Replaces |
|------|---------|----------|
| **Fault** | It can't be reached, or reports an error. | Unavailable |
| **Ignored** | You told Overwatch not to use it in this zone. | Ghosted |

## Names in Home Assistant and in the code

Entity ids, attributes and stored settings keep their names, so automations that use them keep working. Some of those names have an older word: a zone's switch is `on` or `off`, but attributes such as `disarmed_zones` list the zones that are off, and `triggered_disarmed` means that something was detected while the alarm was Disarmed or the zone off.

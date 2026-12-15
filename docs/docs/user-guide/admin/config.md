---
sidebar_position: 2
title: Configuration
---

Paradise is modular by design, allowing you to use any combination of the available features - turning off ones you are not using.

## General

---

![General Settings](@site/static/img/tutorial/admin/admin-config-general.png)

### Database

Paradise uses a database to store configuration, presets, faders & folders. This can be backed up by downloading a database backup. Download one whenever you've made changes you wouldn't want to set up again, and keep it somewhere other than the device.

You can also recall a backup from here, by uploading the file to the device.

:::caution
Uploading a backup replaces everything currently set up. Paradise checks the file is a database before using it, and keeps a copy of the database being replaced on the device, but it is still worth downloading a backup first.
:::

#### Automatic backups

Each time Paradise starts it checks the database, and keeps a copy of it if it has changed since the last copy was taken. The five most recent copies are kept on the device, in a `backups` folder next to the database. As this happens before a new version of Paradise makes any changes to the database, there is always a copy from before an update.

If the database is damaged or can't be opened when Paradise starts - which is what eventually happens to SD cards that have been in use for years - the most recent copy is put back automatically, and a warning is written to the logs.

These copies are on the same SD card as the database, so they won't help if the SD card fails completely.

#### Replacing a failed SD card

1. Install Paradise on a new SD card, following the [installation instructions](../balena-install)
1. Open the Administration Menu, and upload your most recent downloaded database backup
1. Upload the screensaver logo again if you use one, as this is not part of the database backup

### Locking the system

Paradise contains a locking function, which disables any control panels stopping presets from being recalled. This is useful if you want to lock paradise during a performance in a theatre space where a different lighting console is being used for example.

### Hold off software updates whilst the control panel is locked

When Paradise is installed using Balena, software updates are applied as soon as they have downloaded. Applying an update restarts Paradise, which interrupts lighting and sound control for a short time.

With this setting on (which it is by default) updates wait until the control panel is unlocked. If your control panel is locked most of the time you may want to turn this off, or unlock it from time to time, so that updates are still applied. Rebooting the device from the Administration Menu still works whilst updates are being held off.

### Timezone

The timezone is used to decide when [scheduled presets](./scheduled-presets) run, and for the times shown in logs. If it is left empty the timezone of the system is used, which for a Balena install is UTC unless you have set a `TZ` device variable. Choosing your local timezone means scheduled presets follow daylight saving time changes.

### Password

In order to prevent access to the Control Panel from unauthorised users, you can set a password. This is done in the [Administration Menu](../admin/config)

The screen connected to the device itself is never asked for the password, so that it does not get stuck at a password prompt each time the device restarts.

There is no authentication on screensaver and database uploads, or database and log downloads. Anyone on the same network can access these features without a password.

HTTPs is not supported by Paradise Pi, so it is not possible to encrypt these connections and prevent man-in-the-middle attacks.

### Setup & Administration Menu Pin

Require a pin when accessing the Setup & Administration Menu. Leave the pin blank to disable.

Only the numbers 0-9 are allowed in the pin

### Allow access from Control Panel to Admin

See [Remote Control](../control/remote#setup-menu-is-disabled-on-the-device) for more information about disabling access.

### Help page

You can provide information about what Paradise is and what you can control, by using the help page text. This will appear above the link buttons on the help page in the control panel.

## Screensaver

Paradise has a built in screensaver, which is activated after a set period of time.

By default, this screensaver is the words "Tap to unlock". However, you can add an image to the screensaver (such as a logo), which will be displayed instead.

The idle time for the screensaver can be set in this menu, and it defaults to 5 seconds.

## sACN

[sACN (E1.31)](https://en.wikipedia.org/wiki/E1.31) is a protocol for sending lighting data over a network. Most lighting consoles will support sACN, and there are a number of network nodes available that can convert sACN to DMX.

It is an optional feature of Paradise and can be enabled in the configuration menu.

Paradise acts as a sACN transmitter, and so you can control how many universes of lighting data it transmits, along with the sACN priority, name and frequency.  
It _should_ transmit on the first network interface that is available but it is **highly** recommended that you only have one network interface enabled on the device running Paradise. We suggest you disable WiFi on your device if it supports ethernet and WiFi.

The Sampler Time field is used to control how long [Sampling mode](presets/sacn#sampling-mode) runs for.

## OSC

OSC (Open Sound Control) is often used to control sound consoles or other software.

It is an optional feature of Paradise and can be enabled in the configuration menu.

Every console that supports OSC implements the protocol in a different way, so Paradise only supports a number of consoles at this time:

-   Behringer X Series (such as the X32)
-   Behringer X AIR Series
-   Midas M Series (such as the M32)
-   Midas MR Series

Please [open an issue on GitHub](https://github.com/Paradise-Pi/ParadisePi/issues/new?assignees=&labels=enhancement&template=console-request.yml&title=%5BOSC%5D+%3Ctitle%3E) if you think there is another console that should be supported.

You will need to provide the IP address of the console on your local network, and then select the type of console from the dropdown in these settings.

## History Recording

![History page](@site/static/img/tutorial/admin/admin-config-history.png)

The history feature allows you to track user input. This is useful for analysing how Paradise is being used, and can be used to track down user issues, such as accidental button presses or fader movements.

It can also be used to track how often presets are being recalled.

An [analysis tool is provided on this website](/historyParser) to help you analyse the history files.

## Diagnostics

The diagnostics page is used to track the logs Paradise is generating, which can be useful for debugging purposes.

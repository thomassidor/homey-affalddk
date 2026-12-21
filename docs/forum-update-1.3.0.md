**Version 1.3.0 is out in testing:** https://homey.app/en-dk/app/com.thomassidor.affalddk/test/

Just in time for Christmas 🎄 This version picks up the latest changes from [Affaldshåndtering DK](https://github.com/briis/affalddk), the Home Assistant integration by Bjarne Riis and TermeHansen that Affald DK is built on.

### Ikast-Brande: the holiday pickups are back

When a pickup is moved because of a holiday, Ikast-Brande marks the date with stars (`22-12*`). Those dates were dropped, so the next pickup around Christmas and New Year could be skipped or wrong. They're shown again now. The extra residual waste bin (*Enkeltbeholder – Ekstra – Restaffald*) is also included now.

### New waste type: Papir & Plast

Some municipalities collect paper and plastic in the same bin, but not cardboard. Those bins now have their own waste type, **Papir & Plast**, with its own icon. They were shown as *Pap, Papir & Plast* before. This applies to:

Allerød, Hørsholm, Rudersdal, Furesø, Herlev, Ishøj, Vallensbæk, Ballerup, Glostrup, Høje-Taastrup, Rødovre and Egedal.

⚠️ **If you live in one of these municipalities, check your Flows.** Your address gets the new Papir & Plast type by itself, and the old, now empty *Pap, Papir & Plast* is removed from the device. But a Flow card where you picked *Pap, Papir & Plast* as the waste type won't fire any more. Open the Flow and pick **Papir & Plast** instead. Widgets don't need any changes.

### More waste type names

A few more bin names are recognised, so pickups that were skipped now show up. For example the Christmas tree pickup in Høje-Taastrup, and plastic and cartons in Middelfart.

### Feedback welcome

As always, tell me if something looks wrong for your address, especially if you're in Ikast-Brande or one of the Papir & Plast municipalities. If a waste type is missing on your device, post your municipality and the name the municipality uses, and I'll get it added upstream.

### På dansk

Version 1.3.0 er klar til test. Ikast-Brande: tømninger, der er flyttet pga. helligdage, vises igen, så næste tømning omkring jul og nytår er rigtig, og den ekstra restaffaldsbeholder kommer nu med. Ny affaldstype **Papir & Plast** til beholdere med papir og plast, men uden pap (Allerød, Hørsholm, Rudersdal, Furesø, Herlev, Ishøj, Vallensbæk, Ballerup, Glostrup, Høje-Taastrup, Rødovre og Egedal). Den gamle *Pap, Papir & Plast* fjernes selv fra enheden, **men Flows, der bruger den, skal ændres til Papir & Plast.** Appen kender også flere navne på affaldstyper, fx juletræsafhentning i Høje-Taastrup.

God jul, og husk at stille den rigtige spand ud 🗑️

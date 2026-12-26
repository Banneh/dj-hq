/* DJ HQ strings: notifications (notices.js, the bell next to Tasks), English (the source). */
I18N.add('en', 'notices', {
  title: 'Notifications',
  btnNew: { one: 'Notifications, {n} new', other: 'Notifications, {n} new' },
  empty: 'Nothing here yet. What DJ HQ notices and does shows up in this list.',
  failed: 'The list could not be read.',
  loading: 'Reading the list…',
  clear: 'Clear all',
  drop: 'Remove from the list',
  show: 'Show',
  isNew: 'new',
  showItems: 'Show the list',
  hideItems: 'Hide the list',
  nItems: { one: '{n} item', other: '{n} items' },
  more: 'and {n} more',
  openItem: 'Show this track in its playlist',
  plGone: 'This playlist is no longer in DJ HQ',
  kind: {
    sc_gone: {
      title: { one: '{n} track is no longer on SoundCloud', other: '{n} tracks are no longer on SoundCloud' },
      text: { one: '{playlist}. DJ HQ kept its details, so you can still write its tags.',
              other: '{playlist}. DJ HQ kept their details, so you can still write their tags.' },
    },
    pl_changed: {
      title: 'Playlist updated',
      text: '{playlist}: added {added}, removed {removed}',
    },
    moved_in: {
      title: { one: '{n} download moved into the collection', other: '{n} downloads moved into the collection' },
      text: 'Moved automatically.',
    },
    originals_local: {
      title: 'Originals are kept again on this computer',
      text: 'What happens to originals after conversion is now set on each computer. The old choice could have come from another computer, so DJ HQ went back to keeping them. You can change it in Settings.',
    },
  },
});

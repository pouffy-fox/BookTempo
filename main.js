/* BookTempo — lancement. */
BT.App.actions.back = () => { if (history.length > 1) history.back(); else BT.App.go(BT.App.route.name === 'livre' ? 'bibliotheque' : 'accueil'); };
BT.App.start();

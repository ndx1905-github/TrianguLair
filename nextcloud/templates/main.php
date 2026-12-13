<?php
/**
 * SPDX-License-Identifier: MPL-2.0
 *
 * The page inside Nextcloud: the web app (public route of this server) in a frame that fills the
 * page below the Nextcloud header.
 *
 * @var array $_
 * @var \OCP\IL10N $l
 */
?>
<div id="app-content" class="triangulair-content">
<?php if ($_['built']): ?>
	<iframe id="triangulair-frame" src="<?php p($_['src']); ?>" title="TrianguLair" allow="geolocation; camera; clipboard-write; fullscreen"></iframe>
<?php else: ?>
	<div class="emptycontent">
		<h2><?php p($l->t('The web app is missing from this copy of TrianguLair.')); ?></h2>
		<p><?php p($l->t('Install a release archive of the app, or build it with npm run build:nextcloud.')); ?></p>
	</div>
<?php endif; ?>
</div>

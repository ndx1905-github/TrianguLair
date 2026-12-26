<?php
/**
 * SPDX-License-Identifier: MPL-2.0
 *
 * Nextcloud › Settings › TrianguLair (Nextcloud's own settings look). js/personal.js saves.
 *
 * @var array $_
 * @var \OCP\IL10N $l
 */
$share = $_['share'];
$problems = [
	'linksDisabled' => $l->t('Your Nextcloud does not allow public links: your friends cannot read what you share. Ask your administrator to allow links.'),
	'passwordEnforced' => $l->t('Your Nextcloud requires a password on public links: your friends\' apps cannot read through such a link. Ask your administrator to make the password optional.'),
	'publicDavMissing' => $l->t('This Nextcloud is older than version 29: your friends cannot read the folder\'s public link yet.'),
	'failed' => $l->t('The public link could not be made. Try again later.'),
];
?>
<div id="triangulair-settings"
	data-api="<?php p($_['api']); ?>"
	data-saved="<?php p($l->t('Saved')); ?>"
	data-error="<?php p($l->t('Could not save')); ?>"
	data-moved="<?php p($l->t('Folder moved')); ?>"
	data-folder-exists="<?php p($l->t('A folder with that name already exists.')); ?>"
	data-invalid-folder="<?php p($l->t('Choose a folder name without “..”, hidden folders or special characters.')); ?>"
	data-invalid-tshare-url="<?php p($l->t('This address is not allowed: use an address this server reaches on its own network, such as http://127.0.0.1:11434.')); ?>"
	data-invalid-model="<?php p($l->t('Type a model name such as qwen2.5:7b.')); ?>"
	data-test-ok="<?php p($l->t('It works: “Hello” is “{text}”.')); ?>"
	data-test-ok-nextcloud="<?php p($l->t('It works, with this Nextcloud\'s translation: “Hello” is “{text}”.')); ?>"
	data-test-ok-ollama="<?php p($l->t('It works, with your Ollama server: “Hello” is “{text}”.')); ?>"
	data-err-not-configured="<?php p($l->t('No translation source: this Nextcloud\'s translation does not work and no Ollama server is set.')); ?>"
	data-err-unreachable="<?php p($l->t('This server cannot reach the Ollama server at {url}.')); ?>"
	data-err-timeout="<?php p($l->t('The Ollama server at {url} did not answer in time (a model\'s first load can take a while): try again.')); ?>"
	data-err-model-not-found="<?php p($l->t('The Ollama server at {url} has no model “{model}”.')); ?>"
	data-err-no-model="<?php p($l->t('The Ollama server at {url} has no model: type one.')); ?>"
	data-err-ollama="<?php p($l->t('The Ollama server at {url} answered with an error (HTTP {status}).')); ?>"
	data-err-empty="<?php p($l->t('The Ollama server at {url} gave an empty answer.')); ?>"
	data-err-nextcloud-failed="<?php p($l->t('This Nextcloud\'s translation failed ({error}) and no Ollama server is set.')); ?>"
	data-err-http="<?php p($l->t('Your Nextcloud answered with an error (HTTP {status}).')); ?>"
	data-test-failed="<?php p($l->t('No translation: check that Ollama answers this server at this address and has this model.')); ?>"
	data-tshare-revoked="<?php p($l->t('No key is active yet.')); ?>"
	data-link-ok="<?php p($l->t('The public link is ready.')); ?>"
	data-problem-links-disabled="<?php p($problems['linksDisabled']); ?>"
	data-problem-password-enforced="<?php p($problems['passwordEnforced']); ?>"
	data-problem-public-dav-missing="<?php p($problems['publicDavMissing']); ?>"
	data-problem-failed="<?php p($problems['failed']); ?>">

	<div class="section">
		<h2><?php p($l->t('Storage')); ?></h2>
		<p class="settings-hint"><?php p($l->t('TrianguLair keeps your places, encrypted on your devices, in this folder of your files. Your Nextcloud only sees encrypted files.')); ?></p>
		<form id="triangulair-folder-form" class="triangulair-row">
			<label for="triangulair-folder"><?php p($l->t('Folder')); ?></label>
			<input type="text" id="triangulair-folder" name="folder" value="<?php p($_['folder']); ?>" maxlength="200" autocomplete="off" spellcheck="false">
			<button type="submit" class="button primary"><?php p($l->t('Save')); ?></button>
			<button type="button" class="button" id="triangulair-folder-move"><?php p($l->t('Move or rename')); ?></button>
			<span class="triangulair-msg" id="triangulair-folder-msg" role="status"></span>
		</form>
		<p class="settings-hint"><?php p($l->t('“Save” chooses another folder (TrianguLair then offers to move your places to it). “Move or rename” moves the current folder itself: nothing is copied, its links follow it and your devices find it again. You can also move or rename it in Files.')); ?></p>
	</div>

	<div class="section">
		<h2><?php p($l->t('Sharing with friends')); ?></h2>
		<p class="settings-hint"><?php p($l->t('Your friends\' apps read what you share through a read-only public link of the folder. They can only read encrypted files: what each friend sees is decided in TrianguLair.')); ?></p>
		<p id="triangulair-share-state">
		<?php if ($share !== null && $share['readUrl'] !== null): ?>
			<?php p($l->t('The public link is ready.')); ?>
			<?php if ($share['expiration'] !== null): ?>
				<?php p($l->t('Your Nextcloud makes it expire on %s: renew it before then.', [$share['expiration']])); ?>
			<?php endif; ?>
		<?php elseif ($share !== null && $share['problem'] !== null && isset($problems[$share['problem']])): ?>
			<?php p($problems[$share['problem']]); ?>
		<?php else: ?>
			<?php p($l->t('There is no public link yet: TrianguLair makes it when you first open it.')); ?>
		<?php endif; ?>
		</p>
		<?php if ($share !== null && !empty($share['parentShared'])): ?>
			<p class="settings-hint triangulair-warning" id="triangulair-parent-shared"><?php p($l->t('The folder “TrianguLair” or its guests\' folder is shared. It holds your guests\' spaces: do not share it. Only “My places” is shared, by TrianguLair itself, with a read-only link.')); ?></p>
		<?php endif; ?>
		<p class="settings-hint"><?php p($l->t('Layout: TrianguLair › My places (your places, the only folder under your public link) and TrianguLair › Guests (one folder per hosted guest). You may rename or move them: TrianguLair finds them again.')); ?></p>
		<button type="button" class="button" id="triangulair-share"><?php p($l->t('Create or repair the public link')); ?></button>
		<span class="triangulair-msg" id="triangulair-share-msg" role="status"></span>
	</div>

	<div class="section">
		<h2><?php p($l->t('Phones')); ?></h2>
		<p class="settings-hint"><?php p($l->t('To add your phone, open TrianguLair, then Settings › Devices › Add a device › My phone, and scan the QR code. Your phone gets its own app password.')); ?></p>
		<p class="settings-hint">
			<?php p($l->t('To remove a phone\'s access, revoke its app password in')); ?>
			<a href="<?php p($_['securityUrl']); ?>"><?php p($l->t('Settings › Security › Devices & sessions')); ?></a>.
		</p>
		<p class="settings-hint"><?php p($l->t('The address of TrianguLair for phones and friends: %s', [$_['webUrl']])); ?></p>
	</div>

	<?php $ts = $_['translateShare']; ?>
	<div class="section" id="triangulair-tshare">
		<h2><?php p($l->t('Translations')); ?></h2>
		<?php if (!$ts['allowed']): ?>
			<p class="settings-hint"><?php p($l->t('Your administrator has disabled this feature.')); ?></p>
		<?php else: ?>
		<?php
		$nc = $ts['nextcloud'];
		$ollamaSet = $ts['url'] !== '' && $ts['model'] !== '';
		// One source, shown as such: this Nextcloud's Assistant when it works, else the Ollama
		// server set here. The other method's fields appear only when that source does not work.
		?>
		<p id="triangulair-tsource">
		<?php if ($nc !== null): ?>
			<?php p($nc !== '' ? $l->t('Translation: Nextcloud Assistant (%s) — works', [$nc]) : $l->t('Translation: Nextcloud Assistant — works')); ?>
		<?php elseif ($ollamaSet): ?>
			<?php p($l->t('Translation: your Ollama server (%s)', [$ts['model']])); ?>
			<?php if ($ts['nextcloudBroken']): ?>
				<?php p($l->t('(This Nextcloud\'s Assistant failed a moment ago.)')); ?>
			<?php endif; ?>
		<?php elseif ($ts['nextcloudBroken']): ?>
			<?php p($l->t('Translation: Nextcloud Assistant — does not work (it failed a moment ago).')); ?>
		<?php else: ?>
			<?php p($l->t('No translation yet: this Nextcloud has no Assistant translation set up by its administrator.')); ?>
		<?php endif; ?>
		</p>
		<button type="button" class="button" id="triangulair-tself-test"><?php p($l->t('Test')); ?></button>
		<span class="triangulair-msg" id="triangulair-ttest-msg" role="status"></span>
		<?php if ($nc === null): ?>
		<details id="triangulair-tself" <?php if (!$ollamaSet) { print_unescaped('open'); } ?>>
		<summary><?php p($ollamaSet ? $l->t('Change the Ollama server') : $l->t('Use another method: my Ollama server')); ?></summary>
		<p class="settings-hint"><?php p($l->t('This server calls your Ollama server for you and your devices, so it may stay on a private network (this server, your home network, Tailscale or Headscale). The texts are not stored.')); ?></p>
		<form id="triangulair-tself-form">
			<p class="triangulair-row">
				<label for="triangulair-tshare-url"><?php p($l->t('Ollama server (as seen from this server)')); ?></label>
				<input type="url" id="triangulair-tshare-url" name="url" value="<?php p($ts['url']); ?>" placeholder="<?php p($ts['appUrl'] !== '' ? $ts['appUrl'] : 'http://127.0.0.1:11434'); ?>" autocomplete="off" spellcheck="false">
			</p>
			<p class="triangulair-row">
				<label for="triangulair-tshare-model"><?php p($l->t('Model')); ?></label>
				<input type="text" id="triangulair-tshare-model" name="model" value="<?php p($ts['model']); ?>" placeholder="qwen2.5:7b" autocomplete="off" spellcheck="false">
			</p>
			<button type="submit" class="button primary"><?php p($l->t('Save')); ?></button>
			<span class="triangulair-msg" id="triangulair-tself-msg" role="status"></span>
		</form>
		<?php if ($ts['appUrl'] !== ''): ?>
			<p class="settings-hint"><?php p($l->t('Without an address here, TrianguLair tries the one your app uses: %s', [$ts['appUrl']])); ?></p>
		<?php endif; ?>
		<p class="settings-hint"><?php p($l->t('An IPv6 address goes between brackets, for example http://[fd7a:115c:a1e0::1]:11434.')); ?></p>
		</details>
		<?php endif; ?>
		<p class="settings-hint"><?php p($l->t('Whether your friends may use your translation to read your comments is chosen in TrianguLair: Settings › Translation.')); ?></p>
		<?php if ($ts['tokenSet']): ?>
		<p class="settings-hint" id="triangulair-tshare-key"><?php p($l->t('A key for your friends is active (used %s times today).', [(string)$ts['usedToday']])); ?></p>
		<button type="button" class="button" id="triangulair-tshare-revoke"><?php p($l->t('Revoke the key')); ?></button>
		<span class="triangulair-msg" id="triangulair-tshare-msg" role="status"></span>
		<?php endif; ?>
		<?php endif; ?>
	</div>

	<div class="section">
		<h2><?php p($l->t('Privacy')); ?></h2>
		<p class="settings-hint"><?php p($l->t('Your places and notes are encrypted on your devices before they reach your Nextcloud. To show the map and find places, your browser calls these services directly (they see your IP address and the area or the words you search, never your places):')); ?></p>
		<ul class="triangulair-hosts">
			<li><?php p($l->t('OpenFreeMap: the base map')); ?></li>
			<li><?php p($l->t('Overpass (and its public mirrors), Photon, Nominatim, OpenStreetMap: place data and search')); ?></li>
			<li><?php p($l->t('Wikimedia Commons and Wikidata: photos of places')); ?></li>
			<li><?php p($l->t('Translations: the comments you translate (and, if you let them, the ones your friends translate) go to this Nextcloud\'s translation, else to the Ollama server you set here; nothing is stored')); ?></li>
		</ul>
		<p class="settings-hint"><?php p($l->t('Keys kept in Nextcloud (optional): to open TrianguLair from any browser logged in to Nextcloud, this server can keep a copy of your keys, and could then read your places. On by default for administrators, off by default for other users, never for hosted guests. Turn it on or off in TrianguLair › Settings; off deletes the copy.')); ?></p>
		<p class="settings-hint"><?php p($l->t('Addresses:')); ?> <?php p(implode(', ', array_map(static fn (string $h): string => (string)parse_url($h, PHP_URL_HOST), $_['thirdParty']))); ?></p>
	</div>
</div>


import React, { useEffect, useState } from 'react';
import { supabase } from './supabaseClient';
import './Profile.css';

const MAX_FILE_SIZE = 5 * 1024 * 1024;

const ALLOWED_AVATAR_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp'
];

const ALLOWED_CV_TYPES = [
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
];

function getFileExtension(filename) {
  return filename.split('.').pop().toLowerCase();
}

function Profile({
  account = '',
  onAvatarChange,
  onDisplayNameChange
}) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [uploadingCV, setUploadingCV] = useState(false);

  const [userId, setUserId] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [bio, setBio] = useState('');
  const [avatarUrl, setAvatarUrl] = useState('');
  const [skills, setSkills] = useState('');
  const [portfolioUrl, setPortfolioUrl] = useState('');
  const [cvPath, setCvPath] = useState('');
  const [cvPublic, setCvPublic] = useState(false);
  const [cvName, setCvName] = useState('');

  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  // ==================================================
  // LOAD PROFILE
  // ==================================================

  useEffect(() => {
    let active = true;

    async function loadProfile() {
      try {
        setLoading(true);
        setError('');

        const {
          data: { user },
          error: authError
        } = await supabase.auth.getUser();

        if (authError) throw authError;

        if (!user) {
          throw new Error(
            'Please sign in to manage your profile.'
          );
        }

        const { data, error: profileError } = await supabase
          .from('profiles')
          .select(
            'id, display_name, bio, avatar_url, skills, portfolio_url, cv_path, cv_is_public'
          )
          .eq('id', user.id)
          .single();

        if (profileError) throw profileError;

        if (!active) return;

        setUserId(user.id);
        setDisplayName(data.display_name || '');
        setBio(data.bio || '');
        setAvatarUrl(data.avatar_url || '');
        setSkills((data.skills || []).join(', '));
        setPortfolioUrl(data.portfolio_url || '');
        setCvPath(data.cv_path || '');
        setCvPublic(Boolean(data.cv_is_public));

        onAvatarChange?.(data.avatar_url || '');
        onDisplayNameChange?.(data.display_name || '');

        if (data.cv_path) {
          const filename = data.cv_path.split('/').pop();
          setCvName(filename || 'My CV');
        }
      } catch (err) {
        if (active) {
          setError(
            err.message || 'Could not load profile.'
          );
        }
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    }

    loadProfile();

    return () => {
      active = false;
    };
  }, [onAvatarChange, onDisplayNameChange]);

  // ==================================================
  // SAVE PROFILE
  // ==================================================

  async function saveProfile(event) {
    event.preventDefault();

    try {
      setSaving(true);
      setError('');
      setMessage('');

      if (!displayName.trim()) {
        throw new Error(
          'Please enter your display name.'
        );
      }

      const cleanSkills = [
        ...new Set(
          skills
            .split(',')
            .map(skill => skill.trim())
            .filter(Boolean)
        )
      ];

      let cleanPortfolio = portfolioUrl.trim();

      if (
        cleanPortfolio &&
        !/^https?:\/\//i.test(cleanPortfolio)
      ) {
        cleanPortfolio = `https://${cleanPortfolio}`;
      }

      if (cleanPortfolio) {
        try {
          const parsedUrl = new URL(cleanPortfolio);

          if (
            !['http:', 'https:'].includes(parsedUrl.protocol)
          ) {
            throw new Error();
          }
        } catch {
          throw new Error(
            'Please enter a valid portfolio URL.'
          );
        }
      }

      const { error: updateError } = await supabase
        .from('profiles')
        .update({
          display_name: displayName.trim(),
          bio: bio.trim(),
          skills: cleanSkills,
          portfolio_url: cleanPortfolio || null
        })
        .eq('id', userId);

      if (updateError) throw updateError;

      setPortfolioUrl(cleanPortfolio);
      setDisplayName(displayName.trim());

      onDisplayNameChange?.(displayName.trim());

      setMessage('Profile updated successfully.');
    } catch (err) {
      setError(
        err.message || 'Could not save profile.'
      );
    } finally {
      setSaving(false);
    }
  }

  // ==================================================
  // UPLOAD PROFILE PICTURE
  // ==================================================

  async function uploadAvatar(event) {
    const file = event.target.files?.[0];
    event.target.value = '';

    if (!file) return;

    try {
      setUploadingAvatar(true);
      setError('');
      setMessage('');

      if (!userId) {
        throw new Error(
          'Please sign in before uploading a picture.'
        );
      }

      if (!ALLOWED_AVATAR_TYPES.includes(file.type)) {
        throw new Error(
          'Use a JPG, PNG or WebP image.'
        );
      }

      if (file.size > MAX_FILE_SIZE) {
        throw new Error(
          'Profile pictures must be 5 MB or smaller.'
        );
      }

      const extension = getFileExtension(file.name);

      const path = `${userId}/${Date.now()}.${extension}`;

      const { error: uploadError } = await supabase.storage
        .from('avatars')
        .upload(path, file, {
          upsert: false,
          contentType: file.type
        });

      if (uploadError) throw uploadError;

      const { data } = supabase.storage
        .from('avatars')
        .getPublicUrl(path);

      const newAvatarUrl = data.publicUrl;

      const { error: updateError } = await supabase
        .from('profiles')
        .update({
          avatar_url: newAvatarUrl
        })
        .eq('id', userId);

      if (updateError) {
        await supabase.storage
          .from('avatars')
          .remove([path]);

        throw updateError;
      }

      setAvatarUrl(newAvatarUrl);
      onAvatarChange?.(newAvatarUrl);

      setMessage('Profile picture updated.');
    } catch (err) {
      setError(
        err.message || 'Picture upload failed.'
      );
    } finally {
      setUploadingAvatar(false);
    }
  }

  // ==================================================
  // REMOVE PROFILE PICTURE
  // ==================================================

  async function removeAvatar() {
    if (
      !avatarUrl ||
      !window.confirm('Remove your profile picture?')
    ) {
      return;
    }

    try {
      setUploadingAvatar(true);
      setError('');
      setMessage('');

      const marker = '/storage/v1/object/public/avatars/';
      const index = avatarUrl.indexOf(marker);

      if (index === -1) {
        throw new Error(
          'Could not identify the stored profile picture.'
        );
      }

      const path = decodeURIComponent(
        avatarUrl.substring(index + marker.length)
      );

      // First remove the database reference.
      const { error: updateError } = await supabase
        .from('profiles')
        .update({
          avatar_url: null
        })
        .eq('id', userId);

      if (updateError) throw updateError;

      setAvatarUrl('');
      onAvatarChange?.('');

      // Then remove the old Storage object.
      const { error: deleteError } = await supabase.storage
        .from('avatars')
        .remove([path]);

      if (deleteError) {
        setError(
          'Your profile picture was removed from your profile, but the stored file could not be deleted. Please check your Storage permissions.'
        );
        return;
      }

      setMessage('Profile picture removed.');
    } catch (err) {
      setError(
        err.message || 'Could not remove picture.'
      );
    } finally {
      setUploadingAvatar(false);
    }
  }

  // ==================================================
  // UPLOAD CV
  // ==================================================

  async function uploadCV(event) {
    const file = event.target.files?.[0];
    event.target.value = '';

    if (!file) return;

    try {
      setUploadingCV(true);
      setError('');
      setMessage('');

      if (!userId) {
        throw new Error(
          'Please sign in before uploading your CV.'
        );
      }

      if (!ALLOWED_CV_TYPES.includes(file.type)) {
        throw new Error(
          'Upload a PDF or DOCX document.'
        );
      }

      if (file.size > MAX_FILE_SIZE) {
        throw new Error(
          'Your CV must be 5 MB or smaller.'
        );
      }

      const extension = getFileExtension(file.name);

      if (!['pdf', 'docx'].includes(extension)) {
        throw new Error(
          'The file extension must be PDF or DOCX.'
        );
      }

      const path = `${userId}/${Date.now()}.${extension}`;

      const { error: uploadError } = await supabase.storage
        .from('cvs')
        .upload(path, file, {
          upsert: false,
          contentType: file.type
        });

      if (uploadError) throw uploadError;

      const { error: updateError } = await supabase
        .from('profiles')
        .update({
          cv_path: path,
          cv_is_public: false
        })
        .eq('id', userId);

      if (updateError) {
        await supabase.storage
          .from('cvs')
          .remove([path]);

        throw updateError;
      }

      setCvPath(path);
      setCvName(file.name);
      setCvPublic(false);

      setMessage(
        'CV uploaded successfully. It is private by default.'
      );
    } catch (err) {
      setError(
        err.message || 'CV upload failed.'
      );
    } finally {
      setUploadingCV(false);
    }
  }

  // ==================================================
  // DOWNLOAD CV
  // ==================================================

  async function downloadCV() {
    if (!cvPath) return;

    try {
      setError('');
      setMessage('');

      const { data, error: downloadError } = await supabase.storage
        .from('cvs')
        .download(cvPath);

      if (downloadError) throw downloadError;

      const url = URL.createObjectURL(data);
      const link = document.createElement('a');

      link.href = url;
      link.download = cvName || 'PactChain-CV';

      document.body.appendChild(link);
      link.click();
      link.remove();

      // Give the browser time to start the download.
      window.setTimeout(() => {
        URL.revokeObjectURL(url);
      }, 1000);

      setMessage('Your CV download has started.');
    } catch (err) {
      setError(
        err.message || 'Could not download CV.'
      );
    }
  }

  // ==================================================
  // DELETE CV
  // ==================================================

  async function deleteCV() {
    if (
      !cvPath ||
      !window.confirm('Permanently delete your CV?')
    ) {
      return;
    }

    try {
      setUploadingCV(true);
      setError('');
      setMessage('');

      const oldPath = cvPath;

      // First remove the database reference.
      const { error: updateError } = await supabase
        .from('profiles')
        .update({
          cv_path: null,
          cv_is_public: false
        })
        .eq('id', userId);

      if (updateError) throw updateError;

      setCvPath('');
      setCvName('');
      setCvPublic(false);

      // Then delete the file from Storage.
      const { error: deleteError } = await supabase.storage
        .from('cvs')
        .remove([oldPath]);

      if (deleteError) {
        setError(
          'Your CV was removed from your profile, but the stored file could not be deleted. Please check your Storage permissions.'
        );
        return;
      }

      setMessage('CV deleted successfully.');
    } catch (err) {
      setError(
        err.message || 'Could not delete CV.'
      );
    } finally {
      setUploadingCV(false);
    }
  }

  // ==================================================
  // CV VISIBILITY
  // ==================================================

  async function toggleCVVisibility(checked) {
    if (!cvPath) return;

    try {
      setError('');
      setMessage('');

      const { error: updateError } = await supabase
        .from('profiles')
        .update({
          cv_is_public: checked
        })
        .eq('id', userId);

      if (updateError) throw updateError;

      setCvPublic(checked);

      setMessage(
        checked
          ? 'Your CV sharing preference has been saved. Public downloads are not enabled yet.'
          : 'Your CV is private.'
      );
    } catch (err) {
      setError(
        err.message || 'Could not update CV visibility.'
      );
    }
  }

  // ==================================================
  // LOADING AND AUTHENTICATION STATES
  // ==================================================

  if (loading) {
    return (
      <div className="profile-loading">
        Loading your profile...
      </div>
    );
  }

  if (!userId) {
    return (
      <div className="profile-message profile-error">
        {error || 'Please sign in to view your profile.'}
      </div>
    );
  }

  const initials = displayName
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map(part => part[0].toUpperCase())
    .join('');

  // ==================================================
  // PROFILE UI
  // ==================================================

  return (
    <div className="profile-page">

      <div className="profile-heading">
        <div>
          <span className="profile-eyebrow">
            ACCOUNT
          </span>

          <h2>My Profile</h2>

          <p>
            Manage your identity and professional information on PactChain.
          </p>
        </div>
      </div>

      {error && (
        <div className="profile-message profile-error">
          {error}
        </div>
      )}

      {message && (
        <div className="profile-message profile-success">
          {message}
        </div>
      )}

      <form onSubmit={saveProfile}>

        {/* PROFILE PICTURE */}

        <section className="profile-card">

          <div className="profile-card-heading">
            <div>
              <h3>Profile picture</h3>
              <p>Help clients recognise you.</p>
            </div>
          </div>

          <div className="profile-avatar-row">

            {avatarUrl ? (
              <img
                src={avatarUrl}
                alt="Your profile"
                className="profile-avatar"
              />
            ) : (
              <div className="profile-avatar profile-avatar-placeholder">
                {initials || 'U'}
              </div>
            )}

            <div className="profile-avatar-actions">

              <label className="profile-upload-button">
                {uploadingAvatar
                  ? 'Uploading...'
                  : 'Upload picture'}

                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={uploadAvatar}
                  disabled={uploadingAvatar}
                  hidden
                />
              </label>

              {avatarUrl && (
                <button
                  type="button"
                  className="profile-text-button"
                  onClick={removeAvatar}
                  disabled={uploadingAvatar}
                >
                  Remove picture
                </button>
              )}

              <small>
                JPG, PNG or WebP. Maximum 5 MB.
              </small>

            </div>
          </div>
        </section>

        {/* PERSONAL INFORMATION */}

        <section className="profile-card">

          <div className="profile-card-heading">
            <div>
              <h3>Personal information</h3>
              <p>
                Tell other PactChain users about yourself.
              </p>
            </div>
          </div>

          <label className="profile-label">
            Display name

            <input
              className="profile-input"
              value={displayName}
              onChange={event =>
                setDisplayName(event.target.value)
              }
              maxLength={80}
              required
              placeholder="Enter your name"
            />
          </label>

          <label className="profile-label">
            About me

            <textarea
              className="profile-input profile-textarea"
              value={bio}
              onChange={event =>
                setBio(event.target.value)
              }
              maxLength={500}
              rows={4}
              placeholder="Describe your experience and what you do..."
            />

            <small>
              {bio.length}/500 characters
            </small>
          </label>

        </section>

        {/* PROFESSIONAL INFORMATION */}

        <section className="profile-card">

          <div className="profile-card-heading">
            <div>
              <h3>Professional information</h3>
              <p>Showcase your skills and work.</p>
            </div>
          </div>

          <label className="profile-label">
            Skills

            <input
              className="profile-input"
              value={skills}
              onChange={event =>
                setSkills(event.target.value)
              }
              placeholder="React, Solidity, UI Design, Robotics"
            />

            <small>
              Separate skills with commas.
            </small>
          </label>

          <label className="profile-label">
            Portfolio URL

            <input
              className="profile-input"
              type="text"
              value={portfolioUrl}
              onChange={event =>
                setPortfolioUrl(event.target.value)
              }
              placeholder="https://yourportfolio.com"
            />
          </label>

        </section>

        {/* CV / RESUME */}

        <section className="profile-card">

          <div className="profile-card-heading">
            <div>
              <h3>CV / Resume</h3>
              <p>
                Upload your professional CV for future opportunities.
              </p>
            </div>
          </div>

          {cvPath ? (

            <div className="cv-file-row">

              <div className="cv-file-icon">
                {cvName.toLowerCase().endsWith('.docx')
                  ? 'DOCX'
                  : 'PDF'}
              </div>

              <div className="cv-file-details">
                <strong>{cvName}</strong>

                <small>
                  {cvPublic
                    ? 'Marked as shareable'
                    : 'Private CV'}
                </small>
              </div>

              <button
                type="button"
                className="profile-secondary-button"
                onClick={downloadCV}
                disabled={uploadingCV}
              >
                Download
              </button>

              <button
                type="button"
                className="profile-text-button"
                onClick={deleteCV}
                disabled={uploadingCV}
              >
                Delete
              </button>

            </div>

          ) : (

            <div className="cv-upload-area">

              <div className="cv-upload-symbol">
                ↑
              </div>

              <strong>No CV uploaded yet</strong>

              <p>
                Select a PDF or DOCX document, up to 5 MB.
              </p>

              <label className="profile-upload-button">
                {uploadingCV
                  ? 'Uploading...'
                  : 'Choose CV'}

                <input
                  type="file"
                  accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                  onChange={uploadCV}
                  disabled={uploadingCV}
                  hidden
                />
              </label>

            </div>
          )}

          {cvPath && (
            <label className="cv-visibility">

              <input
                type="checkbox"
                checked={cvPublic}
                onChange={event =>
                  toggleCVVisibility(event.target.checked)
                }
                disabled={uploadingCV}
              />

              <span>
                <strong>
                  Allow my CV to be shared publicly
                </strong>

                <small>
                  This saves your sharing preference only.
                  Public CV downloads are not enabled yet.
                  Your CV remains in private storage.
                </small>
              </span>

            </label>
          )}

        </section>

        {/* CONNECTED WALLET */}

        <section className="profile-card">

          <div className="profile-card-heading">
            <div>
              <h3>Connected wallet</h3>
              <p>
                Your current browser wallet connection.
              </p>
            </div>
          </div>

          <div className="profile-wallet">

            {account ? (
              <>
                <span className="wallet-status-dot" />

                <span>{account}</span>
              </>
            ) : (
              <span>
                No wallet connected. Connect your wallet from the dashboard.
              </span>
            )}

          </div>

          <small>
            Wallet ownership verification and permanent profile linking
            will be implemented separately.
          </small>

        </section>

        {/* SAVE PROFILE */}

        <div className="profile-save-row">

          <button
            type="submit"
            className="profile-save-button"
            disabled={saving || uploadingAvatar || uploadingCV}
          >
            {saving
              ? 'Saving...'
              : 'Save profile changes'}
          </button>

        </div>

      </form>
    </div>
  );
}

export default Profile;

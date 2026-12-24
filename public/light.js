// Before anything is drawn: is it light or dark? The settings say it too late,
// and a dark app would begin with a white flash. See `useApplyTheme`.
{
  const theme = localStorage.getItem('anukri-theme');
  const dark = theme === 'dark' || (theme !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.classList.toggle('dark', dark);
  document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
}

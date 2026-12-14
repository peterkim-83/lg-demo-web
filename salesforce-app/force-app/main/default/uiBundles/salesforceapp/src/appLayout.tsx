import { Outlet, Link } from "react-router";

export default function AppLayout() {
	return (
		<>
			<nav className="bg-white border-b border-slate-200 h-11 flex items-center px-5 justify-between">
				<div className="flex items-center gap-6">
					<Link to="/" className="text-sm font-semibold text-slate-900">
						LG Commercial Partner Portal
					</Link>
				</div>
				<span className="text-[11px] font-medium text-slate-600">LG Commercial · Partner Portal</span>
			</nav>
			<Outlet />
		</>
	);
}

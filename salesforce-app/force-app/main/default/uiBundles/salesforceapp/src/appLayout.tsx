import { Outlet, Link, useLocation } from "react-router";

export default function AppLayout() {
	const location = useLocation();
	const isActive = (path: string) => location.pathname === path;

	return (
		<>
			<nav className="bg-white border-b border-slate-200 h-11 flex items-center px-5 justify-between">
				<div className="flex items-center gap-6">
					<Link to="/" className="text-sm font-semibold text-slate-900">
						LG B2B A2UI Studio
					</Link>
					<div className="flex items-center gap-2">
						<Link
							to="/"
							className={`px-2.5 py-1 rounded-md text-xs font-medium ${
								isActive("/") ? "bg-rose-50 text-[#A50034]" : "text-slate-600 hover:bg-slate-100"
							}`}
						>
							A2UI Studio
						</Link>
						<Link
							to="/accounts"
							className={`px-2.5 py-1 rounded-md text-xs font-medium ${
								location.pathname.startsWith("/accounts")
									? "bg-rose-50 text-[#A50034]"
									: "text-slate-600 hover:bg-slate-100"
							}`}
						>
							CRM Accounts
						</Link>
					</div>
				</div>
				<span className="text-[11px] font-mono text-slate-500">Salesforce UIBundle · Stage 2 (Named Credential + CRM)</span>
			</nav>
			<Outlet />
		</>
	);
}
